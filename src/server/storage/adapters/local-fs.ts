import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import type { ChunkResult, ContainerRef, ObjectInfo, ObjectRef, StorageProvider } from "@/server/storage/provider";

type SessionFile = {
  containerId: string;
  name: string;
  mimeType: string;
  tags: Record<string, string>;
  total: number;
  received: number;
  objectId?: string;
};

export class LocalFsStorage implements StorageProvider {
  readonly name = "local";
  readonly capabilities = {
    resumableUploads: true,
    uploadChunkMultiple: 1,
    providerChecksums: [] as Array<"md5" | "sha256">,
    signedUrls: false,
    rangeReads: true,
    atomicMove: true,
  };

  constructor(private root: string) {}

  async ensureContainer(req: { parent?: ContainerRef; name: string }): Promise<ContainerRef> {
    const id = req.parent ? path.join(req.parent.id, req.name) : req.name;
    await mkdir(path.join(this.root, id), { recursive: true });
    return { provider: this.name, id };
  }

  async beginUpload(req: { container: ContainerRef; storedName: string; size: number; mimeType: string; tags: Record<string, string> }) {
    const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const session: SessionFile = {
      containerId: req.container.id,
      name: req.storedName,
      mimeType: req.mimeType,
      tags: req.tags,
      total: req.size,
      received: 0,
    };
    await mkdir(path.join(this.root, ".sessions"), { recursive: true });
    await writeFile(path.join(this.root, ".sessions", `${id}.json`), JSON.stringify(session));
    await writeFile(this.partPath(id), Buffer.alloc(0));
    return { providerState: id };
  }

  async uploadChunk(req: { providerState: string; offset: number; bytes: Uint8Array; total: number }): Promise<ChunkResult> {
    const session = await this.readSession(req.providerState);
    if (session.objectId) {
      const info = await this.stat({ provider: this.name, id: session.objectId });
      return { status: "complete", nextOffset: session.total, object: info ?? undefined };
    }
    if (req.offset !== session.received) return { status: "more", nextOffset: session.received };
    const existing = await readFile(this.partPath(req.providerState));
    await writeFile(this.partPath(req.providerState), Buffer.concat([existing, Buffer.from(req.bytes)]));
    session.received += req.bytes.byteLength;
    if (session.received < req.total) {
      await this.writeSession(req.providerState, session);
      return { status: "more", nextOffset: session.received };
    }
    const objectId = path.join(session.containerId, session.name);
    await mkdir(path.dirname(path.join(this.root, objectId)), { recursive: true });
    const bytes = await readFile(this.partPath(req.providerState));
    await writeFile(path.join(this.root, objectId), bytes);
    await writeFile(path.join(this.root, `${objectId}.tags.json`), JSON.stringify({ mimeType: session.mimeType, tags: session.tags }));
    session.objectId = objectId;
    await this.writeSession(req.providerState, session);
    const info = await this.stat({ provider: this.name, id: objectId });
    return { status: "complete", nextOffset: session.received, object: info ?? undefined };
  }

  async getUploadStatus(providerState: string) {
    const session = await this.readSession(providerState);
    const object = session.objectId ? await this.stat({ provider: this.name, id: session.objectId }) : null;
    return { nextOffset: session.received, complete: Boolean(session.objectId), object: object ?? undefined };
  }

  async abortUpload(providerState: string) {
    await rm(path.join(this.root, ".sessions", `${providerState}.json`), { force: true });
    await rm(this.partPath(providerState), { force: true });
  }

  async stat(ref: ObjectRef): Promise<ObjectInfo | null> {
    try {
      const file = await stat(path.join(this.root, ref.id));
      return { ref, size: file.size, name: path.basename(ref.id) };
    } catch {
      return null;
    }
  }

  async findByTags(req: { container: ContainerRef; tags: Record<string, string>; namePrefix?: string }) {
    const directory = path.join(this.root, req.container.id);
    const matches: ObjectInfo[] = [];
    const pending = [directory];
    while (pending.length > 0) {
      const current = pending.pop();
      if (!current) continue;
      let entries: Array<{ name: string; isDirectory: () => boolean }> = [];
      try {
        entries = await readdir(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          pending.push(full);
          continue;
        }
        if (!entry.name.endsWith(".tags.json")) continue;
        const objectPath = full.slice(0, -".tags.json".length);
        const storedName = path.relative(directory, objectPath);
        if (req.namePrefix && !storedName.startsWith(req.namePrefix) && !path.basename(storedName).startsWith(req.namePrefix)) continue;
        const meta = JSON.parse(await readFile(full, "utf8")) as { tags?: Record<string, string> };
        const tags = meta.tags ?? {};
        if (!Object.entries(req.tags).every(([key, value]) => tags[key] === value)) continue;
        const info = await this.stat({ provider: this.name, id: path.join(req.container.id, storedName) });
        if (info) matches.push(info);
      }
    }
    return matches;
  }

  async openRead(ref: ObjectRef, range?: { start: number; end: number }) {
    const filePath = path.join(this.root, ref.id);
    const info = await stat(filePath);
    const start = range?.start ?? 0;
    const end = range?.end ?? Math.max(info.size - 1, 0);
    const stream = createReadStream(filePath, { start, end });
    return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
  }

  async getDownloadAccess() {
    return { kind: "proxy" as const };
  }

  async move(ref: ObjectRef, to: ContainerRef) {
    const nextId = path.join(to.id, path.basename(ref.id));
    const { rename } = await import("node:fs/promises");
    await mkdir(path.join(this.root, to.id), { recursive: true });
    await rename(path.join(this.root, ref.id), path.join(this.root, nextId));
    await rename(path.join(this.root, `${ref.id}.tags.json`), path.join(this.root, `${nextId}.tags.json`)).catch(() => undefined);
    return { provider: this.name, id: nextId };
  }

  async delete(ref: ObjectRef) {
    await rm(path.join(this.root, ref.id), { force: true });
    await rm(path.join(this.root, `${ref.id}.tags.json`), { force: true });
  }

  private partPath(id: string) {
    return path.join(this.root, ".sessions", `${id}.part`);
  }

  private async readSession(id: string) {
    const raw = await readFile(path.join(this.root, ".sessions", `${id}.json`), "utf8");
    return JSON.parse(raw) as SessionFile;
  }

  private async writeSession(id: string, session: SessionFile) {
    await writeFile(path.join(this.root, ".sessions", `${id}.json`), JSON.stringify(session));
  }
}
