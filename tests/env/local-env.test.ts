import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { missingStorageEnv } from "../../src/server/storage/config";
import { loadLocalEnv } from "../../src/server/env-file";

describe("local env file", () => {
  it("loads a local file without overriding an existing variable or logging the value", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "petlens-env-"));
    const file = path.join(directory, ".env.local");
    await writeFile(file, "PETLENS_R2_BUCKET=from-file\nPETLENS_R2_ACCOUNT_ID=from-file\nPETLENS_R2_SECRET_ACCESS_KEY=from-file\nexport PETLENS_R2_ACCESS_KEY_ID=from-file\n");
    const previous = process.env.PETLENS_R2_BUCKET;
    process.env.PETLENS_R2_BUCKET = "already-set";
    process.env.PETLENS_R2_SECRET_ACCESS_KEY = "";
    try {
      const loaded = loadLocalEnv(file);
      assert.equal(loaded.loaded, true);
      assert.equal(process.env.PETLENS_R2_BUCKET, "already-set");
      assert.equal(process.env.PETLENS_R2_SECRET_ACCESS_KEY, "");
      assert.equal(process.env.PETLENS_R2_ACCOUNT_ID, "from-file");
      assert.equal(process.env.PETLENS_R2_ACCESS_KEY_ID, "from-file");
      const missing = missingStorageEnv({
        PETLENS_R2_BUCKET: "already-set",
        PETLENS_R2_ACCOUNT_ID: "from-file",
        PETLENS_R2_ACCESS_KEY_ID: "from-file",
      } as unknown as NodeJS.ProcessEnv);
      assert.equal(missing.includes("PETLENS_R2_SECRET_ACCESS_KEY"), true);
      assert.equal(JSON.stringify(missing).includes("from-file"), false);
    } finally {
      if (previous === undefined) delete process.env.PETLENS_R2_BUCKET;
      else process.env.PETLENS_R2_BUCKET = previous;
      delete process.env.PETLENS_R2_ACCOUNT_ID;
      delete process.env.PETLENS_R2_SECRET_ACCESS_KEY;
      delete process.env.PETLENS_R2_ACCESS_KEY_ID;
    }
  });
});
