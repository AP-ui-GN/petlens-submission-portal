import type { StorageProvider } from "@/server/storage/provider";

export class StorageService {
  constructor(readonly provider: StorageProvider) {}

  ensureContainer(req: { parent?: { provider: string; id: string }; name: string }) {
    return this.provider.ensureContainer(req);
  }

  beginUpload(req: { container: { provider: string; id: string }; storedName: string; size: number; mimeType: string; tags: Record<string, string> }) {
    return this.provider.beginUpload(req);
  }

  uploadChunk(req: { providerState: string; offset: number; bytes: Uint8Array; total: number }) {
    const length = req.bytes.byteLength;
    const multiple = this.provider.capabilities.uploadChunkMultiple;
    const end = req.offset + length;
    if (end !== req.total && (req.offset % multiple !== 0 || length % multiple !== 0)) {
      throw new Error("The upload chunk is not aligned.");
    }
    return this.provider.uploadChunk(req);
  }

  stat(ref: { provider: string; id: string }) {
    return this.provider.stat(ref);
  }

  findByTags(req: { container: { provider: string; id: string }; tags: Record<string, string>; namePrefix?: string }) {
    return this.provider.findByTags(req);
  }

  move(ref: { provider: string; id: string }, to: { provider: string; id: string }) {
    return this.provider.move(ref, to);
  }
}
