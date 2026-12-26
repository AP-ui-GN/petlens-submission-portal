import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { LocalFsStorage } from "../../src/server/storage/adapters/local-fs";
import { hashPassword, verifyPassword } from "../../src/server/auth/password";
import { readStorageQuotaBytes } from "../../src/server/storage/config";
import { resetDatabase } from "../helpers/db";
import { assertStorageCapacity, storageUsage } from "../../src/server/storage/quota";
import { StorageQuotaExceeded } from "../../src/server/errors";
import { getPool } from "../../src/server/db/pool";

describe("independent storage", () => {
  it("stores and reads a local object without a cloud provider", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "petlens-local-store-"));
    const storage = new LocalFsStorage(root);
    const container = await storage.ensureContainer({ name: "submissions/PL-TEST/Videos" });
    const started = await storage.beginUpload({
      container,
      storedName: "clip.mp4",
      size: 4,
      mimeType: "video/mp4",
      tags: {},
    });
    const done = await storage.uploadChunk({
      providerState: started.providerState,
      offset: 0,
      bytes: Buffer.from("data"),
      total: 4,
    });
    assert.equal(done.status, "complete");
    const info = await storage.stat(done.object!.ref);
    assert.equal(info?.size, 4);
  });

  it("hashes and verifies an independent password", async () => {
    const stored = await hashPassword("correct horse battery");
    assert.equal(await verifyPassword("correct horse battery", stored), true);
    assert.equal(await verifyPassword("wrong password!!", stored), false);
  });

  it("stops new uploads when the configured quota is reached", async () => {
    await resetDatabase();
    const previous = process.env.PETLENS_STORAGE_QUOTA_BYTES;
    process.env.PETLENS_STORAGE_QUOTA_BYTES = "10";
    try {
      assert.equal(readStorageQuotaBytes(), 10);
      await getPool().query(
        `INSERT INTO storage_objects (provider, stored_name, original_filename, size_bytes, status)
         VALUES ('local', 'a', 'a.mp4', 10, 'stored')`,
      );
      const usage = await storageUsage();
      assert.equal(usage.acceptingUploads, false);
      await assert.rejects(() => assertStorageCapacity(1), StorageQuotaExceeded);
    } finally {
      if (previous === undefined) delete process.env.PETLENS_STORAGE_QUOTA_BYTES;
      else process.env.PETLENS_STORAGE_QUOTA_BYTES = previous;
    }
  });
});
