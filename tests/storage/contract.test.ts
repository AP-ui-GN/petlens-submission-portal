import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { LocalFsStorage } from "../../src/server/storage/adapters/local-fs";
import { MemoryStorage } from "../../src/server/storage/adapters/memory";
import { StorageService } from "../../src/server/storage/service";
import type { StorageProvider } from "../../src/server/storage/provider";
import { storedObjectName } from "../../src/server/storage/naming";

async function exercise(provider: StorageProvider) {
  const service = new StorageService(provider);
  const container = await service.ensureContainer({ name: "PL-2026-0001" });
  const again = await service.ensureContainer({ name: "PL-2026-0001" });
  assert.equal(again.id, container.id);
  const storedName = storedObjectName("VID-000001", "IMG_0001.mp4");
  const otherName = storedObjectName("VID-000002", "IMG_0001.mp4");
  assert.notEqual(storedName, otherName);
  const first = await service.beginUpload({ container, storedName, size: 5, mimeType: "video/mp4", tags: { videoId: "VID-000001" } });
  const repeated = await service.uploadChunk({ providerState: first.providerState, offset: 0, bytes: new Uint8Array([1, 2]), total: 5 });
  assert.equal(repeated.status, "more");
  const replay = await service.uploadChunk({ providerState: first.providerState, offset: 0, bytes: new Uint8Array([1, 2]), total: 5 });
  assert.equal(replay.nextOffset, 2);
  const done = await service.uploadChunk({ providerState: first.providerState, offset: 2, bytes: new Uint8Array([3, 4, 5]), total: 5 });
  assert.equal(done.status, "complete");
  assert.equal(done.object?.size, 5);
  const found = await service.findByTags({ container, tags: { videoId: "VID-000001" } });
  assert.equal(found.length, 1);
  assert.equal(await service.stat({ provider: provider.name, id: "missing" }), null);
  const destination = await service.ensureContainer({ name: "moved" });
  if (done.object) {
    const moved = await service.move(done.object.ref, destination);
    assert.equal(moved.provider, provider.name);
  }
}

describe("storage providers", () => {
  it("keeps the memory adapter on the same contract", async () => {
    await exercise(new MemoryStorage());
  });

  it("keeps the local filesystem adapter on the same contract", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "petlens-fs-"));
    try {
      await exercise(new LocalFsStorage(directory));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
