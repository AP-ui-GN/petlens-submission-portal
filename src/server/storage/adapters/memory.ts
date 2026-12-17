import type { ChunkResult, ContainerRef, ObjectInfo, ObjectRef, StorageProvider } from "@/server/storage/provider";

type Stored = {
  id: string;
  containerId: string;
  name: string;
  mimeType: string;
  tags: Record<string, string>;
  bytes: Uint8Array;
  complete: boolean;
};

type Session = {
  id: string;
  containerId: string;
  name: string;
  mimeType: string;
  tags: Record<string, string>;
  total: number;
  received: number;
  chunks: Map<number, Uint8Array>;
  complete: boolean;
  objectId?: string;
};

export class MemoryStorage implements StorageProvider {
  readonly name = "memory";
  readonly capabilities = {
    resumableUploads: true,
    uploadChunkMultiple: 1,
    providerChecksums: [] as Array<"md5" | "sha256">,
    signedUrls: false,
    rangeReads: true,
    atomicMove: true,
  };
  private containers = new Map<string, { id: string; parentId?: string; name: string }>();
  private objects = new Map<string, Stored>();
  private sessions = new Map<string, Session>();
  private sequence = 1;
  moves: Array<{ id: string; to: string }> = [];

  async ensureContainer(req: { parent?: ContainerRef; name: string }): Promise<ContainerRef> {
    const parentId = req.parent?.id;
    for (const container of this.containers.values()) {
      if (container.name === req.name && container.parentId === parentId) return { provider: this.name, id: container.id };
    }
    const id = `mem-c-${this.sequence++}`;
    this.containers.set(id, { id, parentId, name: req.name });
    return { provider: this.name, id };
  }

  async beginUpload(req: { container: ContainerRef; storedName: string; size: number; mimeType: string; tags: Record<string, string> }) {
    const id = `mem-s-${this.sequence++}`;
    this.sessions.set(id, {
      id,
      containerId: req.container.id,
      name: req.storedName,
      mimeType: req.mimeType,
      tags: req.tags,
      total: req.size,
      received: 0,
      chunks: new Map(),
      complete: false,
    });
    return { providerState: id };
  }

  async uploadChunk(req: { providerState: string; offset: number; bytes: Uint8Array; total: number }): Promise<ChunkResult> {
    const session = this.sessions.get(req.providerState);
    if (!session) throw new Error("The upload session does not exist.");
    if (session.complete && session.objectId) {
      const object = this.objects.get(session.objectId);
      return { status: "complete", nextOffset: session.total, object: object ? this.info(object) : undefined };
    }
    if (req.offset < session.received) return { status: "more", nextOffset: session.received };
    if (req.offset !== session.received) return { status: "more", nextOffset: session.received };
    session.chunks.set(req.offset, req.bytes);
    session.received += req.bytes.byteLength;
    if (session.received < req.total) return { status: "more", nextOffset: session.received };
    const bytes = new Uint8Array(session.received);
    let cursor = 0;
    for (const start of [...session.chunks.keys()].sort((a, b) => a - b)) {
      const chunk = session.chunks.get(start);
      if (!chunk) continue;
      bytes.set(chunk, cursor);
      cursor += chunk.byteLength;
    }
    const objectId = `mem-o-${this.sequence++}`;
    const stored: Stored = {
      id: objectId,
      containerId: session.containerId,
      name: session.name,
      mimeType: session.mimeType,
      tags: session.tags,
      bytes,
      complete: true,
    };
    this.objects.set(objectId, stored);
    session.complete = true;
    session.objectId = objectId;
    return { status: "complete", nextOffset: session.received, object: this.info(stored) };
  }

  async getUploadStatus(providerState: string) {
    const session = this.sessions.get(providerState);
    if (!session) return { nextOffset: 0, complete: false };
    const object = session.objectId ? this.objects.get(session.objectId) : undefined;
    return { nextOffset: session.received, complete: session.complete, object: object ? this.info(object) : undefined };
  }

  async abortUpload(providerState: string) {
    this.sessions.delete(providerState);
  }

  async stat(ref: ObjectRef) {
    const object = this.objects.get(ref.id);
    return object ? this.info(object) : null;
  }

  async findByTags(req: { container: ContainerRef; tags: Record<string, string>; namePrefix?: string }) {
    const matches: ObjectInfo[] = [];
    for (const object of this.objects.values()) {
      if (object.containerId !== req.container.id) continue;
      if (req.namePrefix && !object.name.startsWith(req.namePrefix)) continue;
      const tagged = Object.entries(req.tags).every(([key, value]) => object.tags[key] === value);
      if (tagged) matches.push(this.info(object));
    }
    return matches;
  }

  async openRead(ref: ObjectRef, range?: { start: number; end: number }) {
    const object = this.objects.get(ref.id);
    if (!object) throw new Error("The file is missing.");
    const start = range?.start ?? 0;
    const end = range?.end ?? object.bytes.byteLength - 1;
    const slice = object.bytes.slice(start, end + 1);
    return new ReadableStream({
      start(controller) {
        controller.enqueue(slice);
        controller.close();
      },
    });
  }

  async getDownloadAccess() {
    return { kind: "proxy" as const };
  }

  async move(ref: ObjectRef, to: ContainerRef) {
    const object = this.objects.get(ref.id);
    if (!object) throw new Error("The file is missing.");
    object.containerId = to.id;
    this.moves.push({ id: ref.id, to: to.id });
    return { provider: this.name, id: ref.id };
  }

  async delete(ref: ObjectRef) {
    this.objects.delete(ref.id);
  }

  private info(object: Stored): ObjectInfo {
    return { ref: { provider: this.name, id: object.id }, size: object.bytes.byteLength, mimeType: object.mimeType, name: object.name };
  }
}
