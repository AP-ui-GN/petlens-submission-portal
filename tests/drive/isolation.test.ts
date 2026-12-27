import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readObjectStoreConfig, storageReady } from "../../src/server/storage/config";

describe("storage isolation", () => {
  it("does not treat missing R2 credentials as production-ready", () => {
    assert.equal(storageReady({ PETLENS_ENV: "production" } as unknown as NodeJS.ProcessEnv), false);
    assert.throws(
      () => readObjectStoreConfig({ PETLENS_ENV: "production" } as unknown as NodeJS.ProcessEnv),
      /not configured/,
    );
  });
});
