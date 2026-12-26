import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { LocalFsStorage } from "../../src/server/storage/adapters/local-fs";

describe("object listing", () => {
  it("finds stored objects by name prefix", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "petlens-list-"));
    const storage = new LocalFsStorage(root);
    const container = await storage.ensureContainer({ name: "submissions/PL-TEST/Videos" });
    const started = await storage.beginUpload({ container, storedName: "VID-1__clip.mp4", size: 4, mimeType: "video/mp4", tags: { submissionId: "PL-TEST" } });
    await storage.uploadChunk({ providerState: started.providerState, offset: 0, bytes: Buffer.from("data"), total: 4 });
    const found = await storage.findByTags({ container, tags: { submissionId: "PL-TEST" }, namePrefix: "VID-1" });
    assert.equal(found.length, 1);
  });
});
