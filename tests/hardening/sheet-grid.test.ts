import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readObjectStoreConfig } from "../../src/server/storage/config";

describe("independent storage configuration", () => {
  it("uses local storage when R2 credentials are absent outside production", () => {
    const config = readObjectStoreConfig({} as NodeJS.ProcessEnv);
    assert.equal(config.provider, "local");
  });
});
