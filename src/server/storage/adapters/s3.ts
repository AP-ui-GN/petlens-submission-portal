import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { ObjectStoreConfig } from "@/server/storage/config";
import type { ChunkResult, ContainerRef, ObjectInfo, ObjectRef, StorageProvider } from "@/server/storage/provider";

type UploadState = {
  key: string;
  uploadId?: string;
  mimeType: string;
  size: number;
  parts: Array<{ partNumber: number; etag: string }>;
  received: number;
};

export class S3CompatibleStorage implements StorageProvider {
  readonly name: string;
  readonly capabilities = {
    resumableUploads: true,
    uploadChunkMultiple: 5 * 1024 * 1024,
    providerChecksums: ["sha256"] as Array<"md5" | "sha1" | "sha256">,
    signedUrls: true,
    rangeReads: true,
    atomicMove: false,
  };

  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: ObjectStoreConfig) {
    if (!config.endpoint || !config.accessKeyId || !config.secretAccessKey) {
      throw new Error("S3-compatible storage credentials are incomplete.");
    }
    this.name = config.provider === "s3" ? "s3" : "r2";
    this.bucket = config.bucket;
    this.client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      forcePathStyle: true,
      // Recent AWS SDK defaults add CRC32 checksums that R2 and some S3-compatible stores reject,
      // including empty-body checksums on presigned PUT URLs.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }

  async ensureContainer(req: { parent?: ContainerRef; name: string }): Promise<ContainerRef> {
    const id = req.parent ? `${req.parent.id.replace(/\/$/, "")}/${req.name}` : req.name;
    return { provider: this.name, id };
  }

  async beginUpload(req: { container: ContainerRef; storedName: string; size: number; mimeType: string; tags: Record<string, string> }) {
    const key = `${req.container.id.replace(/\/$/, "")}/${req.storedName}`;
    if (req.size <= this.capabilities.uploadChunkMultiple) {
      const state: UploadState = { key, mimeType: req.mimeType, size: req.size, parts: [], received: 0 };
      return { providerState: JSON.stringify(state) };
    }
    const created = await this.client.send(new CreateMultipartUploadCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: req.mimeType,
      Metadata: req.tags,
    }));
    if (!created.UploadId) throw new Error("Storage did not start the multipart upload.");
    const state: UploadState = { key, uploadId: created.UploadId, mimeType: req.mimeType, size: req.size, parts: [], received: 0 };
    return { providerState: JSON.stringify(state) };
  }

  async uploadChunk(req: { providerState: string; offset: number; bytes: Uint8Array; total: number }): Promise<ChunkResult> {
    const state = parseState(req.providerState);
    if (req.offset !== state.received) return { status: "more", nextOffset: state.received };
    if (!state.uploadId) {
      if (req.offset + req.bytes.byteLength < req.total) {
        throw new Error("A single upload must send the whole file.");
      }
      await this.client.send(new PutObjectCommand({
        Bucket: this.bucket,
        Key: state.key,
        Body: req.bytes,
        ContentType: state.mimeType,
      }));
      const info = await this.stat({ provider: this.name, id: state.key });
      return { status: "complete", nextOffset: req.total, object: info ?? undefined, providerState: JSON.stringify(state) };
    }
    const partNumber = state.parts.length + 1;
    const uploaded = await this.client.send(new UploadPartCommand({
      Bucket: this.bucket,
      Key: state.key,
      UploadId: state.uploadId,
      PartNumber: partNumber,
      Body: req.bytes,
    }));
    if (!uploaded.ETag) throw new Error("Storage did not confirm the uploaded part.");
    state.parts.push({ partNumber, etag: uploaded.ETag });
    state.received += req.bytes.byteLength;
    if (state.received < req.total) {
      return { status: "more", nextOffset: state.received, providerState: JSON.stringify(state) };
    }
    await this.client.send(new CompleteMultipartUploadCommand({
      Bucket: this.bucket,
      Key: state.key,
      UploadId: state.uploadId,
      MultipartUpload: { Parts: state.parts.map((part) => ({ ETag: part.etag, PartNumber: part.partNumber })) },
    }));
    const info = await this.stat({ provider: this.name, id: state.key });
    return { status: "complete", nextOffset: state.received, object: info ?? undefined, providerState: JSON.stringify(state) };
  }

  async getUploadStatus(providerState: string, total: number) {
    const state = parseState(providerState);
    const object = state.received >= total ? await this.stat({ provider: this.name, id: state.key }) : null;
    return { nextOffset: state.received, complete: Boolean(object), object: object ?? undefined };
  }

  async checkConnectivity() {
    await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    return true;
  }

  async putBytes(key: string, bytes: Uint8Array, mimeType: string, metadata: Record<string, string> = {}) {
    await this.client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: bytes,
      ContentType: mimeType,
      Metadata: metadata,
    }));
  }

  async readBytes(key: string) {
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!result.Body) throw new Error("The stored file could not be read.");
    return Buffer.from(await result.Body.transformToByteArray());
  }

  async headMetadata(key: string) {
    const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
    return {
      size: Number(head.ContentLength ?? 0),
      mimeType: head.ContentType ?? "",
      metadata: head.Metadata ?? {},
      etag: head.ETag ?? "",
    };
  }

  async listUploadedParts(key: string, uploadId: string) {
    const parts: Array<{ partNumber: number; etag: string; size: number }> = [];
    let marker: string | undefined;
    do {
      const listed = await this.client.send(new ListPartsCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumberMarker: marker,
      }));
      for (const part of listed.Parts ?? []) {
        if (!part.PartNumber || !part.ETag) continue;
        parts.push({ partNumber: part.PartNumber, etag: part.ETag, size: Number(part.Size ?? 0) });
      }
      marker = listed.IsTruncated ? listed.NextPartNumberMarker : undefined;
    } while (marker);
    return parts;
  }

  async abortMultipart(key: string, uploadId: string) {
    await this.client.send(new AbortMultipartUploadCommand({
      Bucket: this.bucket,
      Key: key,
      UploadId: uploadId,
    }));
  }

  async abortUpload(providerState: string) {
    const state = parseState(providerState);
    if (!state.uploadId) return;
    await this.client.send(new AbortMultipartUploadCommand({
      Bucket: this.bucket,
      Key: state.key,
      UploadId: state.uploadId,
    }));
  }

  async stat(ref: ObjectRef): Promise<ObjectInfo | null> {
    try {
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: ref.id }));
      return {
        ref,
        size: Number(head.ContentLength ?? 0),
        mimeType: head.ContentType,
        name: ref.id.split("/").pop(),
        modifiedAt: head.LastModified,
      };
    } catch {
      return null;
    }
  }

  async findByTags(req: { container: ContainerRef; tags: Record<string, string>; namePrefix?: string }) {
    const listed = await this.listObjects(req.container.id, req.namePrefix);
    return listed.filter((item) => item.name?.startsWith(req.namePrefix ?? ""));
  }

  async openRead(ref: ObjectRef, range?: { start: number; end: number }) {
    const result = await this.client.send(new GetObjectCommand({
      Bucket: this.bucket,
      Key: ref.id,
      Range: range ? `bytes=${range.start}-${range.end}` : undefined,
    }));
    if (!result.Body) throw new Error("The stored file could not be read.");
    return result.Body.transformToWebStream();
  }

  async getDownloadAccess(ref: ObjectRef, opts: { ttlSeconds: number; filename: string }) {
    const url = await getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: ref.id,
        ResponseContentDisposition: `attachment; filename="${opts.filename.replaceAll('"', "")}"`,
      }),
      { expiresIn: opts.ttlSeconds },
    );
    return { kind: "url" as const, url, expiresAt: new Date(Date.now() + opts.ttlSeconds * 1000) };
  }

  async move(ref: ObjectRef, to: ContainerRef): Promise<ObjectRef> {
    const next = `${to.id.replace(/\/$/, "")}/${ref.id.split("/").pop()}`;
    await this.client.send(new CopyObjectCommand({
      Bucket: this.bucket,
      CopySource: `${this.bucket}/${ref.id}`,
      Key: next,
    }));
    await this.delete(ref);
    return { provider: this.name, id: next };
  }

  async delete(ref: ObjectRef) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: ref.id }));
  }

  async listObjects(prefix: string, namePrefix?: string) {
    const objects: ObjectInfo[] = [];
    let token: string | undefined;
    do {
      const result = await this.client.send(new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: namePrefix ? `${prefix.replace(/\/$/, "")}/${namePrefix}` : prefix,
        ContinuationToken: token,
      }));
      for (const item of result.Contents ?? []) {
        if (!item.Key) continue;
        objects.push({
          ref: { provider: this.name, id: item.Key },
          size: Number(item.Size ?? 0),
          name: item.Key.split("/").pop(),
          modifiedAt: item.LastModified,
        });
      }
      token = result.IsTruncated ? result.NextContinuationToken : undefined;
    } while (token);
    return objects;
  }

  async presignPut(key: string, mimeType: string, ttlSeconds: number) {
    return getSignedUrl(
      this.client,
      new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: mimeType }),
      { expiresIn: ttlSeconds },
    );
  }

  async presignPart(key: string, uploadId: string, partNumber: number, ttlSeconds: number) {
    return getSignedUrl(
      this.client,
      new UploadPartCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId, PartNumber: partNumber }),
      { expiresIn: ttlSeconds },
    );
  }

  async createMultipart(key: string, mimeType: string) {
    const created = await this.client.send(new CreateMultipartUploadCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: mimeType,
    }));
    if (!created.UploadId) throw new Error("Storage did not start the multipart upload.");
    return created.UploadId;
  }

  async completeMultipart(key: string, uploadId: string, parts: Array<{ partNumber: number; etag: string }>) {
    await this.client.send(new CompleteMultipartUploadCommand({
      Bucket: this.bucket,
      Key: key,
      UploadId: uploadId,
      MultipartUpload: {
        Parts: parts
          .slice()
          .sort((a, b) => a.partNumber - b.partNumber)
          .map((part) => ({ ETag: part.etag, PartNumber: part.partNumber })),
      },
    }));
  }
}

function parseState(providerState: string): UploadState {
  return JSON.parse(providerState) as UploadState;
}
