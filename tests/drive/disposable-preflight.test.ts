import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { missingStorageEnv } from "../../src/server/storage/config";

describe("storage preflight", () => {
  it("lists missing R2 settings without inventing credentials", () => {
    const missing = missingStorageEnv({} as NodeJS.ProcessEnv);
    assert.equal(missing.includes("PETLENS_R2_BUCKET"), true);
  });
});
