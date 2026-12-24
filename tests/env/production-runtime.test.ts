import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertProductionRuntime, validateRuntimeEnv } from "../../src/server/env";

const complete = {
  PETLENS_ENV: "production",
  DATABASE_URL: "postgres://petlens_app:secret@127.0.0.1:5432/petlens",
  DATABASE_MIGRATE_URL: "postgres://petlens_migrator:secret@127.0.0.1:5432/petlens",
  PETLENS_DATA_KEY: "a".repeat(64),
  GOOGLE_OAUTH_CLIENT_ID: "client",
  GOOGLE_OAUTH_CLIENT_SECRET: "secret",
  GOOGLE_OAUTH_REFRESH_TOKEN: "refresh",
  GOOGLE_SHEET_ID: "sheet",
  GOOGLE_DATASET_ROOT_FOLDER_ID: "root",
  GOOGLE_INCOMING_FOLDER_ID: "incoming",
  GOOGLE_APPROVED_FOLDER_ID: "approved",
  GOOGLE_REJECTED_FOLDER_ID: "rejected",
} as unknown as NodeJS.ProcessEnv;

describe("production runtime configuration", () => {
  it("does not require production secrets outside production", () => {
    assert.equal(validateRuntimeEnv({} as NodeJS.ProcessEnv).ok, true);
  });

  it("fails closed when production secrets are missing or development bypasses are set", () => {
    const missing = validateRuntimeEnv({ PETLENS_ENV: "production" } as unknown as NodeJS.ProcessEnv);
    assert.equal(missing.ok, false);
    assert.equal(missing.missing.includes("DATABASE_URL"), true);
    assert.equal(missing.missing.includes("GOOGLE_OAUTH_REFRESH_TOKEN"), true);
    const bypass = validateRuntimeEnv({ ...complete, PETLENS_SKIP_DRIVE: "1" });
    assert.equal(bypass.ok, false);
    assert.deepEqual(bypass.forbidden, ["PETLENS_SKIP_DRIVE"]);
    assert.throws(() => assertProductionRuntime({ PETLENS_ENV: "production" } as unknown as NodeJS.ProcessEnv), /incomplete/);
    assert.throws(() => assertProductionRuntime({ ...complete, PETLENS_ADMIN_DEV_LOGIN: "1" }), /PETLENS_ADMIN_DEV_LOGIN/);
    assert.equal(assertProductionRuntime(complete).ok, true);
  });
});

describe("api token scopes", () => {
  it("rejects unknown scope names and keeps videos:read", async () => {
    const { scopeAllows } = await import("../../src/server/auth/api-tokens");
    assert.equal(scopeAllows("owner", ["videos:read"], "videos:read"), true);
    assert.equal(scopeAllows("owner", ["admin:all"], "admin:all"), false);
    assert.equal(scopeAllows("dataset_user", ["pii:read"], "pii:read"), false);
  });
});
