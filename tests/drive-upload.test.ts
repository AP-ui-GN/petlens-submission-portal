import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { LocalFsStorage } from "../src/server/storage/adapters/local-fs";

describe("object storage upload", () => {
  it("stores two files that share an original name under distinct object keys", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "petlens-object-"));
    const storage = new LocalFsStorage(root);
    const container = await storage.ensureContainer({ name: "submissions/PL-TEST/Videos" });
    for (const name of ["VID-1__clip.mp4", "VID-2__clip.mp4"]) {
      const started = await storage.beginUpload({ container, storedName: name, size: 4, mimeType: "video/mp4", tags: {} });
      const done = await storage.uploadChunk({ providerState: started.providerState, offset: 0, bytes: Buffer.from("data"), total: 4 });
      assert.equal(done.status, "complete");
    }
    const first = await storage.stat({ provider: "local", id: path.join(container.id, "VID-1__clip.mp4") });
    const second = await storage.stat({ provider: "local", id: path.join(container.id, "VID-2__clip.mp4") });
    assert.equal(first?.size, 4);
    assert.equal(second?.size, 4);
  });
});
