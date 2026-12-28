import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { classifyStorageError, runStorageProbe, verifyStorageConnectivity } from "../../src/server/storage/connectivity";
import { resetStorageRuntime } from "../../src/server/storage/runtime";

describe("storage connectivity probe", () => {
  it("does not treat missing production settings as a successful connection", async () => {
    const previous = snapshotEnv();
    try {
      process.env.PETLENS_ENV = "production";
      delete process.env.PETLENS_R2_ACCOUNT_ID;
      delete process.env.PETLENS_R2_ACCESS_KEY_ID;
      delete process.env.PETLENS_R2_SECRET_ACCESS_KEY;
      delete process.env.PETLENS_R2_BUCKET;
      delete process.env.PETLENS_S3_ENDPOINT;
      delete process.env.PETLENS_S3_BUCKET;
      delete process.env.PETLENS_S3_ACCESS_KEY_ID;
      delete process.env.PETLENS_S3_SECRET_ACCESS_KEY;
      resetStorageRuntime();
      const bucket = await verifyStorageConnectivity();
      const probe = await runStorageProbe();
      assert.equal(bucket.ok, false);
      assert.equal(bucket.status, "not-configured");
      assert.equal(probe.ok, false);
      assert.equal(probe.status, "not-configured");
    } finally {
      restoreEnv(previous);
      resetStorageRuntime();
    }
  });

  it("writes, reads, verifies, and deletes a disposable local object", async () => {
    const previous = snapshotEnv();
    const root = await mkdtemp(path.join(tmpdir(), "petlens-probe-"));
    try {
      delete process.env.PETLENS_ENV;
      delete process.env.PETLENS_R2_ACCOUNT_ID;
      delete process.env.PETLENS_R2_ACCESS_KEY_ID;
      delete process.env.PETLENS_R2_SECRET_ACCESS_KEY;
      delete process.env.PETLENS_R2_BUCKET;
      delete process.env.PETLENS_S3_ENDPOINT;
      delete process.env.PETLENS_S3_BUCKET;
      delete process.env.PETLENS_S3_ACCESS_KEY_ID;
      delete process.env.PETLENS_S3_SECRET_ACCESS_KEY;
      process.env.PETLENS_LOCAL_STORAGE_ROOT = root;
      resetStorageRuntime();
      const probe = await runStorageProbe();
      assert.equal(probe.ok, true);
      assert.equal(probe.status, "local-development");
      assert.equal(probe.probe, "write-read-delete");
      assert.match(probe.key ?? "", /^connectivity-tests\//);
    } finally {
      restoreEnv(previous);
      resetStorageRuntime();
    }
  });

  it("classifies authentication and bucket failures without exposing secrets", () => {
    assert.equal(classifyStorageError({ name: "InvalidAccessKeyId" }, "bucket"), "authentication-failure");
    assert.equal(classifyStorageError({ name: "SignatureDoesNotMatch" }, "bucket"), "authentication-failure");
    assert.equal(classifyStorageError({ name: "NoSuchBucket", $metadata: { httpStatusCode: 404 } }, "bucket"), "bucket-inaccessible");
    assert.equal(classifyStorageError({ name: "Unknown", $metadata: { httpStatusCode: 403 } }, "bucket"), "authentication-failure");
    assert.equal(classifyStorageError({ name: "AccessDenied", $metadata: { httpStatusCode: 403 } }, "bucket"), "authentication-failure");
    assert.equal(classifyStorageError(new Error("connect ECONNREFUSED"), "bucket"), "unreachable");
    assert.equal(classifyStorageError(new Error("write failed"), "write"), "write-failure");
  });
});

function snapshotEnv() {
  return {
    PETLENS_ENV: process.env.PETLENS_ENV,
    PETLENS_R2_ACCOUNT_ID: process.env.PETLENS_R2_ACCOUNT_ID,
    PETLENS_R2_ACCESS_KEY_ID: process.env.PETLENS_R2_ACCESS_KEY_ID,
    PETLENS_R2_SECRET_ACCESS_KEY: process.env.PETLENS_R2_SECRET_ACCESS_KEY,
    PETLENS_R2_BUCKET: process.env.PETLENS_R2_BUCKET,
    PETLENS_S3_ENDPOINT: process.env.PETLENS_S3_ENDPOINT,
    PETLENS_S3_BUCKET: process.env.PETLENS_S3_BUCKET,
    PETLENS_S3_ACCESS_KEY_ID: process.env.PETLENS_S3_ACCESS_KEY_ID,
    PETLENS_S3_SECRET_ACCESS_KEY: process.env.PETLENS_S3_SECRET_ACCESS_KEY,
    PETLENS_LOCAL_STORAGE_ROOT: process.env.PETLENS_LOCAL_STORAGE_ROOT,
  };
}

function restoreEnv(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
