import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { missingGoogleEnv } from "../../src/server/env";
import { loadLocalEnv } from "../../src/server/env-file";

describe("local env file", () => {
  it("loads a local file without overriding an existing variable or logging the value", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "petlens-env-"));
    const file = path.join(directory, ".env.local");
    await writeFile(file, "GOOGLE_SHEET_ID=from-file\nGOOGLE_OAUTH_CLIENT_ID=from-file\nGOOGLE_OAUTH_CLIENT_SECRET=from-file\nexport GOOGLE_INCOMING_FOLDER_ID=from-file\n");
    const previous = process.env.GOOGLE_SHEET_ID;
    process.env.GOOGLE_SHEET_ID = "already-set";
    process.env.GOOGLE_OAUTH_CLIENT_SECRET = "";
    try {
      const loaded = loadLocalEnv(file);
      assert.equal(loaded.loaded, true);
      assert.equal(process.env.GOOGLE_SHEET_ID, "already-set");
      assert.equal(process.env.GOOGLE_OAUTH_CLIENT_SECRET, "");
      assert.equal(process.env.GOOGLE_OAUTH_CLIENT_ID, "from-file");
      assert.equal(process.env.GOOGLE_INCOMING_FOLDER_ID, "from-file");
      const missing = missingGoogleEnv({
        GOOGLE_SHEET_ID: "already-set",
        GOOGLE_OAUTH_CLIENT_ID: "from-file",
        GOOGLE_INCOMING_FOLDER_ID: "from-file",
      } as unknown as NodeJS.ProcessEnv);
      assert.equal(missing.includes("GOOGLE_OAUTH_CLIENT_SECRET"), true);
      assert.equal(missing.includes("GOOGLE_OAUTH_REFRESH_TOKEN"), true);
      assert.equal(missing.includes("GOOGLE_DATASET_ROOT_FOLDER_ID"), true);
      assert.equal(missing.includes("GOOGLE_APPROVED_FOLDER_ID"), true);
      assert.equal(missing.includes("GOOGLE_REJECTED_FOLDER_ID"), true);
      assert.equal(JSON.stringify(missing).includes("from-file"), false);
    } finally {
      if (previous === undefined) delete process.env.GOOGLE_SHEET_ID;
      else process.env.GOOGLE_SHEET_ID = previous;
      delete process.env.GOOGLE_OAUTH_CLIENT_ID;
      delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
      delete process.env.GOOGLE_INCOMING_FOLDER_ID;
    }
  });
});
