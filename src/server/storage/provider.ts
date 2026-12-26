export type ObjectRef = { provider: string; id: string };
export type ContainerRef = { provider: string; id: string };

export type StorageCapabilities = {
  resumableUploads: boolean;
  uploadChunkMultiple: number;
  providerChecksums: Array<"md5" | "sha1" | "sha256">;
  signedUrls: boolean;
  rangeReads: boolean;
  atomicMove: boolean;
  maxObjectBytes?: number;
};

export type ObjectInfo = {
  ref: ObjectRef;
  size: number;
  mimeType?: string;
  md5?: string;
  sha256?: string;
  name?: string;
  modifiedAt?: Date;
};

export type ChunkResult = {
  status: "more" | "complete";
  nextOffset: number;
  object?: ObjectInfo;
  providerState?: string;
};

export interface StorageProvider {
  readonly name: string;
  readonly capabilities: StorageCapabilities;
  ensureContainer(req: { parent?: ContainerRef; name: string }): Promise<ContainerRef>;
  beginUpload(req: {
    container: ContainerRef;
    storedName: string;
    size: number;
    mimeType: string;
    tags: Record<string, string>;
  }): Promise<{ providerState: string }>;
  uploadChunk(req: { providerState: string; offset: number; bytes: Uint8Array; total: number }): Promise<ChunkResult>;
  getUploadStatus(providerState: string, total: number): Promise<{ nextOffset: number; complete: boolean; object?: ObjectInfo }>;
  abortUpload(providerState: string): Promise<void>;
  stat(ref: ObjectRef): Promise<ObjectInfo | null>;
  findByTags(req: { container: ContainerRef; tags: Record<string, string>; namePrefix?: string }): Promise<ObjectInfo[]>;
  openRead(ref: ObjectRef, range?: { start: number; end: number }): Promise<ReadableStream<Uint8Array>>;
  getDownloadAccess(ref: ObjectRef, opts: { ttlSeconds: number; filename: string }): Promise<{ kind: "proxy" } | { kind: "url"; url: string; expiresAt: Date }>;
  move(ref: ObjectRef, to: ContainerRef): Promise<ObjectRef>;
  delete(ref: ObjectRef): Promise<void>;
}
