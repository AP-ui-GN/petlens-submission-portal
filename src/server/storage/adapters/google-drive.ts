import { createWriteStream } from "node:fs";
import { open, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { randomBytes } from "node:crypto";
import type { GoogleConfig } from "@/server/google/config";
import { requestAccessToken } from "@/server/google/auth";
import { SubmissionNotSaved } from "@/server/google/errors";
import { googleJson } from "@/server/google/http";
import { queryDriveOffset, uploadDriveRange } from "@/server/google/ranges";
import { storedObjectName } from "@/server/storage/naming";
import type { ChunkResult, ContainerRef, ObjectInfo, ObjectRef, StorageProvider } from "@/server/storage/provider";

type DriveFile = { id: string; name: string; mimeType?: string; size?: string; md5Checksum?: string; appProperties?: Record<string, string> };

export const DATASET_FOLDER_NAME = "Petlens Dataset";
export const INCOMING_VIDEOS_FOLDER_NAME = "01 - Incoming Videos";
export const APPROVED_VIDEOS_FOLDER_NAME = "02 - Approved Videos";
export const REJECTED_VIDEOS_FOLDER_NAME = "03 - Rejected Videos";

const DRIVE_CAPABILITIES = {
  resumableUploads: true,
  uploadChunkMultiple: 262144,
  providerChecksums: ["md5"] as Array<"md5">,
  signedUrls: false,
  rangeReads: true,
  atomicMove: false,
};

export class GoogleDriveStorage implements StorageProvider {
  readonly name = "gdrive";
  readonly capabilities = DRIVE_CAPABILITIES;
  private tokenPromise: Promise<string> | null = null;

  constructor(
    private config: GoogleConfig,
    private fetchImpl: typeof fetch = fetch,
    private incomingFolderId = process.env.GOOGLE_INCOMING_FOLDER_ID?.trim() || "",
  ) {}

  private token() {
    this.tokenPromise ??= requestAccessToken(this.config, this.fetchImpl);
    return this.tokenPromise;
  }

  async ensureContainer(req: { parent?: ContainerRef; name: string }): Promise<ContainerRef> {
    const token = await this.token();
    const parentId = req.parent?.id || this.incomingFolderId || (await findIncomingVideosFolder(token, this.fetchImpl));
    const existing = await findChildFolder(token, parentId, req.name, this.fetchImpl);
    const id = existing ?? (await createDriveFolder(token, req.name, this.fetchImpl, parentId));
    return { provider: this.name, id };
  }

  async beginUpload(req: { container: ContainerRef; storedName: string; size: number; mimeType: string; tags: Record<string, string> }) {
    const token = await this.token();
    const location = await startResumable(token, req.container.id, req.storedName, req.mimeType, req.size, req.tags, this.fetchImpl);
    return { providerState: location };
  }

  async uploadChunk(req: { providerState: string; offset: number; bytes: Uint8Array; total: number }): Promise<ChunkResult> {
    const pushed = await uploadDriveRange(req.providerState, req.offset, req.offset + req.bytes.byteLength - 1, req.total, req.bytes, this.fetchImpl);
    if (!pushed.fileId) return { status: "more", nextOffset: pushed.uploadedBytes };
    return {
      status: "complete",
      nextOffset: pushed.uploadedBytes,
      object: { ref: { provider: this.name, id: pushed.fileId }, size: pushed.uploadedBytes },
    };
  }

  async getUploadStatus(providerState: string, total: number) {
    const response = await this.fetchImpl(providerState, {
      method: "PUT",
      headers: { "content-range": `bytes */${total}` },
    });
    if (response.status === 200 || response.status === 201) {
      const payload = (await response.json().catch(() => null)) as { id?: string; size?: string } | null;
      return {
        nextOffset: total,
        complete: true,
        object: payload?.id ? { ref: { provider: this.name, id: payload.id }, size: Number(payload.size ?? total) } : undefined,
      };
    }
    const range = response.headers.get("range");
    const nextOffset = range?.includes("-") ? Number(range.split("-")[1]) + 1 : 0;
    return { nextOffset: Number.isFinite(nextOffset) ? nextOffset : 0, complete: false };
  }

  async abortUpload() {
    return;
  }

  async stat(ref: ObjectRef): Promise<ObjectInfo | null> {
    const token = await this.token();
    const response = await this.fetchImpl(
      `https://www.googleapis.com/drive/v3/files/${ref.id}?fields=id,name,size,mimeType,md5Checksum`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    if (response.status === 404) return null;
    const payload = (await response.json().catch(() => null)) as DriveFile | null;
    if (!response.ok || !payload?.id) return null;
    return { ref, size: Number(payload.size ?? 0), mimeType: payload.mimeType, md5: payload.md5Checksum, name: payload.name };
  }

  async findByTags(req: { container: ContainerRef; tags: Record<string, string>; namePrefix?: string }) {
    const token = await this.token();
    const tagQuery = Object.entries(req.tags)
      .map(([key, value]) => `appProperties has { key='${escapeDriveQuery(key)}' and value='${escapeDriveQuery(value)}' }`)
      .join(" and ");
    const files = await queryDrive(
      token,
      `'${req.container.id}' in parents and trashed=false${tagQuery ? ` and ${tagQuery}` : ""}`,
      this.fetchImpl,
    );
    return files
      .filter((file) => !req.namePrefix || file.name.startsWith(req.namePrefix))
      .map((file) => ({ ref: { provider: this.name, id: file.id }, size: Number(file.size ?? 0), mimeType: file.mimeType, md5: file.md5Checksum, name: file.name }));
  }

  async openRead(ref: ObjectRef, range?: { start: number; end: number }) {
    const token = await this.token();
    const response = await this.fetchImpl(`https://www.googleapis.com/drive/v3/files/${ref.id}?alt=media`, {
      headers: {
        authorization: `Bearer ${token}`,
        ...(range ? { range: `bytes=${range.start}-${range.end}` } : {}),
      },
    });
    if (!response.ok || !response.body) throw new SubmissionNotSaved("Drive did not return the file.");
    return response.body;
  }

  async getDownloadAccess() {
    return { kind: "proxy" as const };
  }

  async move(ref: ObjectRef, to: ContainerRef): Promise<ObjectRef> {
    const token = await this.token();
    const current = await googleJson<{ parents?: string[] }>(
      this.fetchImpl,
      `https://www.googleapis.com/drive/v3/files/${ref.id}?fields=parents`,
      token,
    );
    const remove = (current.parents ?? []).join(",");
    await googleJson(
      this.fetchImpl,
      `https://www.googleapis.com/drive/v3/files/${ref.id}?addParents=${to.id}&removeParents=${remove}`,
      token,
      {},
      "PATCH",
    );
    return ref;
  }

  async delete(ref: ObjectRef) {
    const token = await this.token();
    await deleteDriveFile(token, ref.id, this.fetchImpl);
  }
}

export async function downloadDriveFile(token: string, fileId: string, destPath: string, fetchImpl: typeof fetch) {
  const response = await fetchImpl(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok || !response.body) throw new SubmissionNotSaved("Drive did not return the stored archive.");
  await pipeline(Readable.fromWeb(response.body as import("stream/web").ReadableStream<Uint8Array>), createWriteStream(destPath));
}

export async function findDatasetChildFolder(token: string, name: string, fetchImpl: typeof fetch) {
  const datasets = await queryDrive(
    token,
    `name='${escapeDriveQuery(DATASET_FOLDER_NAME)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    fetchImpl,
  );
  const dataset = datasets[0];
  if (!dataset) throw new SubmissionNotSaved("The Drive folder Petlens Dataset could not be found. Nothing was moved.");
  const children = await queryDrive(
    token,
    `name='${escapeDriveQuery(name)}' and '${dataset.id}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    fetchImpl,
  );
  if (!children[0]) throw new SubmissionNotSaved(`The Drive folder ${name} could not be found. Nothing was moved.`);
  return children[0].id;
}

export async function findIncomingVideosFolder(token: string, fetchImpl: typeof fetch) {
  const configured = process.env.GOOGLE_INCOMING_FOLDER_ID?.trim();
  if (configured) return configured;
  const datasets = await queryDrive(
    token,
    `name='${escapeDriveQuery(DATASET_FOLDER_NAME)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    fetchImpl,
  );
  const dataset = datasets[0];
  if (!dataset) throw new SubmissionNotSaved("The Drive folder Petlens Dataset could not be found. Nothing was saved.");
  const incoming = await queryDrive(
    token,
    `name='${escapeDriveQuery(INCOMING_VIDEOS_FOLDER_NAME)}' and '${dataset.id}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    fetchImpl,
  );
  if (!incoming[0]) {
    throw new SubmissionNotSaved("The Drive folder 01 - Incoming Videos could not be found in Petlens Dataset. Nothing was saved.");
  }
  return incoming[0].id;
}

export async function createSubmissionFolder(token: string, submissionId: string, fetchImpl: typeof fetch) {
  const parentId = await findIncomingVideosFolder(token, fetchImpl);
  const existing = await findChildFolder(token, parentId, submissionId, fetchImpl);
  if (existing) return existing;
  return createDriveFolder(token, submissionId, fetchImpl, parentId);
}

export async function ensureSubmissionTree(token: string, submissionId: string, fetchImpl: typeof fetch) {
  const rootId = await createSubmissionFolder(token, submissionId, fetchImpl);
  const videos = await ensureFolder(token, rootId, "Videos", fetchImpl);
  const dataset = await ensureFolder(token, rootId, "Dataset", fetchImpl);
  const documents = await ensureFolder(token, rootId, "Documents", fetchImpl);
  return { rootId, videosId: videos, datasetId: dataset, documentsId: documents };
}

export async function createDriveFolder(token: string, name: string, fetchImpl: typeof fetch, parentId?: string) {
  const response = await fetchImpl("https://www.googleapis.com/drive/v3/files", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      name,
      mimeType: "application/vnd.google-apps.folder",
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  const payload = (await response.json().catch(() => null)) as { id?: string } | null;
  if (!response.ok || !payload?.id) throw new SubmissionNotSaved("Drive did not create a folder. Nothing was saved.");
  return payload.id;
}

export async function findSubmissionFolder(token: string, submissionId: string, fetchImpl: typeof fetch) {
  const parentId = await findIncomingVideosFolder(token, fetchImpl);
  return findChildFolder(token, parentId, submissionId, fetchImpl);
}

export async function storeDriveFile(
  token: string,
  submissionFolderId: string,
  relativeName: string,
  diskPath: string,
  mime: string,
  fetchImpl: typeof fetch,
  storedName?: string,
) {
  const parts = relativeName.split("/").filter((part) => part.length > 0);
  const fileName = parts.pop();
  if (!fileName) throw new SubmissionNotSaved("The file name is missing. Nothing was saved.");
  let parentId = submissionFolderId;
  for (const part of parts) parentId = await ensureFolder(token, parentId, part, fetchImpl);
  const name = storedName ?? storedObjectName(`file-${randomBytes(4).toString("hex")}`, fileName);
  return uploadFromDisk(token, parentId, name, diskPath, mime, fetchImpl);
}

async function ensureFolder(token: string, parentId: string, name: string, fetchImpl: typeof fetch) {
  const existing = await findChildFolder(token, parentId, name, fetchImpl);
  if (existing) return existing;
  return createDriveFolder(token, name, fetchImpl, parentId);
}

async function findChildFolder(token: string, parentId: string, name: string, fetchImpl: typeof fetch) {
  const files = await queryDrive(
    token,
    `name='${escapeDriveQuery(name)}' and '${parentId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    fetchImpl,
  );
  return files[0]?.id ?? null;
}

export async function submissionByteTotal(token: string, folderId: string, fetchImpl: typeof fetch) {
  const files = await listStoredFiles(token, folderId, fetchImpl);
  return files.reduce((sum, file) => sum + Number(file.size ?? 0), 0);
}

export async function listStoredFiles(token: string, folderId: string, fetchImpl: typeof fetch): Promise<DriveFile[]> {
  const children = await queryDrive(token, `'${folderId}' in parents and trashed=false`, fetchImpl);
  const files: DriveFile[] = [];
  for (const child of children) {
    if (child.mimeType === "application/vnd.google-apps.folder") files.push(...(await listStoredFiles(token, child.id, fetchImpl)));
    else files.push(child);
  }
  return files;
}

export async function deleteDriveFile(token: string, fileId: string, fetchImpl: typeof fetch) {
  const response = await fetchImpl(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new SubmissionNotSaved("Drive did not remove the empty submission folder.");
}

const DRIVE_UPLOAD_CHUNK = 256 * 1024;

export function sessionDriveUploader(token: string, fetchImpl: typeof fetch) {
  return {
    name: "gdrive",
    async beginUpload(req: { container: { id: string }; storedName: string; size: number; mimeType: string; tags: Record<string, string> }) {
      return { providerState: await startResumable(token, req.container.id, req.storedName, req.mimeType, req.size, req.tags, fetchImpl) };
    },
    async uploadChunk(req: { providerState: string; offset: number; bytes: Uint8Array; total: number }) {
      const pushed = await uploadDriveRange(req.providerState, req.offset, req.offset + req.bytes.byteLength - 1, req.total, req.bytes, fetchImpl);
      if (!pushed.fileId) return { status: "more" as const, nextOffset: pushed.uploadedBytes };
      return {
        status: "complete" as const,
        nextOffset: pushed.uploadedBytes,
        object: { ref: { provider: "gdrive", id: pushed.fileId }, size: pushed.uploadedBytes },
      };
    },
  };
}

async function uploadFromDisk(token: string, parentId: string, name: string, diskPath: string, mime: string, fetchImpl: typeof fetch) {
  const size = (await stat(diskPath)).size;
  const location = await startResumable(token, parentId, name, mime, size, {}, fetchImpl);
  const file = await open(diskPath, "r");
  try {
    let offset = 0;
    let failures = 0;
    while (offset < size) {
      const length = Math.min(DRIVE_UPLOAD_CHUNK, size - offset);
      const buffer = Buffer.alloc(length);
      const read = await file.read(buffer, 0, length, offset);
      if (read.bytesRead !== length) throw new SubmissionNotSaved(`Drive did not store ${name}. The submission was not recorded.`);
      try {
        const pushed = await uploadDriveRange(location, offset, offset + length - 1, size, buffer, fetchImpl);
        if (pushed.uploadedBytes < offset) throw new SubmissionNotSaved(`Drive did not store ${name}. The submission was not recorded.`);
        if (!pushed.fileId && pushed.uploadedBytes === offset) {
          failures += 1;
          if (failures > 2) throw new SubmissionNotSaved(`Drive did not store ${name}. The submission was not recorded.`);
          continue;
        }
        failures = 0;
        offset = pushed.uploadedBytes;
        if (pushed.fileId) return pushed.fileId;
      } catch (error) {
        failures += 1;
        if (failures > 2) {
          if (error instanceof SubmissionNotSaved) throw error;
          throw new SubmissionNotSaved(`Drive did not store ${name}. The submission was not recorded.`);
        }
        offset = await queryDriveOffset(location, size, fetchImpl);
      }
    }
  } finally {
    await file.close();
  }
  throw new SubmissionNotSaved(`Drive did not store ${name}. The submission was not recorded.`);
}

async function startResumable(
  token: string,
  parentId: string,
  name: string,
  mime: string,
  size: number,
  tags: Record<string, string>,
  fetchImpl: typeof fetch,
) {
  const started = await fetchImpl("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "x-upload-content-type": mime,
      "x-upload-content-length": String(size),
    },
    body: JSON.stringify({
      name,
      parents: [parentId],
      ...(Object.keys(tags).length > 0 ? { appProperties: { ...tags, pl: "1" } } : {}),
    }),
  });
  const location = started.headers.get("location");
  if (!started.ok || !location) throw new SubmissionNotSaved(`Drive did not store ${name}. The submission was not recorded.`);
  return location;
}

const MAX_DRIVE_PAGES = 20;

async function queryDrive(token: string, query: string, fetchImpl: typeof fetch) {
  const files: DriveFile[] = [];
  const seenIds = new Set<string>();
  const seenTokens = new Set<string>();
  let pageToken = "";
  for (let page = 0; page < MAX_DRIVE_PAGES; page += 1) {
    if (pageToken) {
      if (seenTokens.has(pageToken)) return files;
      seenTokens.add(pageToken);
    }
    const url =
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}` +
      "&fields=nextPageToken,files(id,name,mimeType,size,md5Checksum,appProperties)&pageSize=1000" +
      (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "");
    const payload = await googleJson<{ files?: DriveFile[]; nextPageToken?: string }>(fetchImpl, url, token);
    for (const file of payload.files ?? []) {
      if (!file.id || seenIds.has(file.id)) continue;
      seenIds.add(file.id);
      files.push(file);
    }
    const next = payload.nextPageToken ?? "";
    if (!next) return files;
    pageToken = next;
  }
  throw new SubmissionNotSaved("Drive returned too many pages. The folder list is incomplete.");
}

function escapeDriveQuery(value: string) {
  return value.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
}
