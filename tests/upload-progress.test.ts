import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchStoredUpload, nextChunkRange, uploadPercent, DRIVE_CHUNK_MULTIPLE } from "../src/lib/upload-progress";
import { parseContentRange, offsetFromRangeHeader, uploadDriveRange } from "../src/server/google/ranges";
import { rateLimit, resetRateLimitForTests } from "../src/server/rate-limit";
import { recordChunk, reserveUpload } from "../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "./helpers/db";

describe("upload progress", () => {
  it("uses transferred bytes and keeps non-final chunks on the Drive boundary", () => {
    assert.equal(uploadPercent(0, 1000), 0);
    assert.equal(uploadPercent(250, 1000), 25);
    assert.equal(uploadPercent(1000, 1000), 100);
    assert.equal(uploadPercent(50, 0), 0);
    const first = nextChunkRange(0, DRIVE_CHUNK_MULTIPLE * 3);
    assert.deepEqual(first, { start: 0, end: DRIVE_CHUNK_MULTIPLE - 1 });
    const last = nextChunkRange(DRIVE_CHUNK_MULTIPLE * 2, DRIVE_CHUNK_MULTIPLE * 2 + 100);
    assert.equal(last?.end, DRIVE_CHUNK_MULTIPLE * 2 + 99);
    assert.equal(parseContentRange("bytes 0-255/1000", 1000)?.end, 255);
    assert.equal(parseContentRange("bytes 0-10/5", 5), null);
    assert.equal(offsetFromRangeHeader("bytes=0-255"), 256);
  });

  it("matches a reselected file only when the name and size are the same", () => {
    const sessions = [{ name: "walk.mp4", size: 10, uploadId: "upl-1", uploadedBytes: 4, status: "uploading" as const }];
    assert.equal(matchStoredUpload({ name: "walk.mp4", size: 10 }, sessions)?.uploadId, "upl-1");
    assert.equal(matchStoredUpload({ name: "walk.mp4", size: 11 }, sessions), null);
  });
});

describe("upload sessions", () => {
  it("does not reserve two files that together exceed the submission limit", async () => {
    await resetDatabase();
    const created = await sampleSubmission("limit");
    const base = {
      submissionId: created.submissionId,
      name: "walk.mp4",
      relativePath: "walk.mp4",
      category: "video",
      size: 60,
      mimeType: "video/mp4",
      maxSubmissionBytes: 100,
    };
    const results = await Promise.allSettled([
      reserveUpload({ ...base, clientFileKey: crypto.randomUUID() }),
      reserveUpload({ ...base, clientFileKey: crypto.randomUUID(), name: "other.mp4", relativePath: "other.mp4" }),
    ]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(results.filter((result) => result.status === "rejected").length, 1);
  });

  it("returns the confirmed byte count for the same file key instead of starting over", async () => {
    await resetDatabase();
    const created = await sampleSubmission("resume");
    const clientFileKey = crypto.randomUUID();
    const first = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey,
      name: "walk.mp4",
      relativePath: "walk.mp4",
      category: "video",
      size: 300,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    await recordChunk(first.id, 256);
    const again = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey,
      name: "walk.mp4",
      relativePath: "walk.mp4",
      category: "video",
      size: 300,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    assert.equal(again.id, first.id);
    assert.equal(again.uploadedBytes, 256);
    assert.equal(again.driveSessionUrl, null);
  });
});

describe("drive chunk upload", () => {
  it("reads the confirmed range from a 308 and the file id from the final chunk", async () => {
    const partial = await uploadDriveRange("https://upload.example/session", 0, 255, 300, new Uint8Array(256), async () => {
      return new Response(null, { status: 308, headers: { range: "bytes=0-255" } });
    });
    assert.equal(partial.uploadedBytes, 256);
    assert.equal(partial.fileId, undefined);
    const done = await uploadDriveRange("https://upload.example/session", 256, 299, 300, new Uint8Array(44), async () => {
      return new Response(JSON.stringify({ id: "file-1" }), { status: 200, headers: { "content-type": "application/json" } });
    });
    assert.equal(done.fileId, "file-1");
    assert.equal(done.uploadedBytes, 300);
  });
});

describe("rate limit", () => {
  it("blocks the request after the limit inside the window", () => {
    resetRateLimitForTests();
    assert.equal(rateLimit("ip", 2, 1000, 0), true);
    assert.equal(rateLimit("ip", 2, 1000, 10), true);
    assert.equal(rateLimit("ip", 2, 1000, 20), false);
    assert.equal(rateLimit("ip", 2, 1000, 2000), true);
  });
});
