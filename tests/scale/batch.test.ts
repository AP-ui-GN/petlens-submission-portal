import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { reserveUpload } from "../../src/server/uploads/sessions";
import { getPool } from "../../src/server/db/pool";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("batch scale", () => {
  it("records 500 video rows for one submission", async () => {
    await resetDatabase();
    const created = await sampleSubmission("scale");
    const started = Date.now();
    const heapBefore = process.memoryUsage().heapUsed;
    for (let index = 0; index < 500; index += 1) {
      await reserveUpload({
        submissionId: created.submissionId,
        clientFileKey: crypto.randomUUID(),
        name: `clip-${index}.mp4`,
        relativePath: `clip-${index}.mp4`,
        category: "video",
        size: 1024,
        mimeType: "video/mp4",
        maxSubmissionBytes: 500 * 1024 * 1024,
      });
    }
    const count = await getPool().query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM videos v JOIN submissions s ON s.id = v.submission_id WHERE s.public_id = $1",
      [created.submissionId],
    );
    const elapsed = Date.now() - started;
    const heapMb = Math.round((process.memoryUsage().heapUsed - heapBefore) / 1024 / 1024);
    assert.equal(count.rows[0]?.count, 500);
    assert.ok(elapsed < 60_000, `500 rows took ${elapsed}ms`);
    assert.ok(heapMb < 200, `heap grew ${heapMb}MB`);
    console.log(`scale 500 rows ${elapsed}ms heapDeltaMb ${heapMb}`);
  });
});