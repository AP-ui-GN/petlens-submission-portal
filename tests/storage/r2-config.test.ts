import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { storedObjectName } from "../../src/server/storage/naming";
import { readMultipartPartSize, readObjectStoreConfig, readUploadConcurrency, storageReady } from "../../src/server/storage/config";

describe("R2 production storage configuration", () => {
  it("builds object names that keep duplicate filenames distinct", () => {
    assert.equal(storedObjectName("VID-000001", "walk.mp4"), "VID-000001/walk.mp4");
    assert.equal(storedObjectName("VID-000002", "walk.mp4"), "VID-000002/walk.mp4");
  });

  it("refuses local storage when production R2 settings are missing", () => {
    assert.equal(storageReady({ PETLENS_ENV: "production" } as unknown as NodeJS.ProcessEnv), false);
    assert.throws(
      () => readObjectStoreConfig({ PETLENS_ENV: "production" } as unknown as NodeJS.ProcessEnv),
      /not configured/,
    );
  });

  it("uses R2 when production credentials are present", () => {
    const config = readObjectStoreConfig({
      PETLENS_ENV: "production",
      PETLENS_R2_ACCOUNT_ID: "account",
      PETLENS_R2_ACCESS_KEY_ID: "access",
      PETLENS_R2_SECRET_ACCESS_KEY: "secret",
      PETLENS_R2_BUCKET: "petlens",
    } as unknown as NodeJS.ProcessEnv);
    assert.equal(config.provider, "r2");
    assert.equal(config.endpoint, "https://account.r2.cloudflarestorage.com");
    assert.equal(config.region, "auto");
  });

  it("keeps multipart parts at or above the R2 minimum", () => {
    assert.equal(readMultipartPartSize({ PETLENS_MULTIPART_PART_SIZE_BYTES: "1024" } as unknown as NodeJS.ProcessEnv), 8 * 1024 * 1024);
    assert.equal(readUploadConcurrency({ PETLENS_MAX_CONCURRENT_UPLOADS: "3" } as unknown as NodeJS.ProcessEnv), 3);
  });

  it("does not put SDK checksum query parameters on a presigned PUT URL", async () => {
    const { S3CompatibleStorage } = await import("../../src/server/storage/adapters/s3");
    const storage = new S3CompatibleStorage({
      provider: "r2",
      endpoint: "https://account.r2.cloudflarestorage.com",
      region: "auto",
      bucket: "petlens",
      accessKeyId: "access",
      secretAccessKey: "secret",
      localRoot: "/tmp/petlens-objects",
    });
    const url = await storage.presignPut("connectivity-tests/example.txt", "text/plain", 60);
    assert.match(url, /X-Amz-Signature=/);
    assert.doesNotMatch(url, /x-amz-checksum-crc32/i);
    assert.doesNotMatch(url, /x-amz-sdk-checksum-algorithm/i);
  });
});
