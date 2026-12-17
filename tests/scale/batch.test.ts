import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { reserveUpload } from "../../src/server/uploads/sessions";
import { getPool } from "../../src/server/db/pool";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("batch scale", () => {
  it("records 1000 video rows for one submission without colliding", async () => {
    await resetDatabase();
    const created = await sampleSubmission("scale");
    const started = Date.now();
    const heapBefore = process.memoryUsage().heapUsed;
    for (let index = 0; index < 1000; index += 1) {
      await reserveUpload({
        submissionId: created.submissionId,
        clientFileKey: crypto.randomUUID(),
        name: index % 2 === 0 ? "walk.mp4" : `clip-${index}.mp4`,
        relativePath: index % 2 === 0 ? "walk.mp4" : `clip-${index}.mp4`,
        category: "video",
        size: 1024,
        mimeType: "video/mp4",
        maxSubmissionBytes: 1000 * 1024 * 1024,
      });
    }
    const count = await getPool().query<{ videos: number; objects: number; names: number }>(
      `SELECT COUNT(v.id)::int AS videos,
              COUNT(DISTINCT v.storage_object_id)::int AS objects,
              COUNT(DISTINCT so.stored_name)::int AS names
       FROM videos v
       JOIN submissions s ON s.id = v.submission_id
       JOIN storage_objects so ON so.id = v.storage_object_id
       WHERE s.public_id = $1`,
      [created.submissionId],
    );
    const elapsed = Date.now() - started;
    const heapMb = Math.round((process.memoryUsage().heapUsed - heapBefore) / 1024 / 1024);
    assert.equal(count.rows[0]?.videos, 1000);
    assert.equal(count.rows[0]?.objects, 1000);
    assert.equal(count.rows[0]?.names, 1000);
    assert.ok(elapsed < 120_000, `1000 rows took ${elapsed}ms`);
    assert.ok(heapMb < 256, `heap grew ${heapMb}MB`);
    console.log(`scale 1000 reserved rows ${elapsed}ms heapDeltaMb ${heapMb}`);
  });

  it("keeps two researchers' reservations on their own submissions", async () => {
    await resetDatabase();
    const first = await sampleSubmission("left");
    const second = await sampleSubmission("right");
    await Promise.all([reserveBatch(first.submissionId, 25), reserveBatch(second.submissionId, 25)]);
    const counts = await getPool().query<{ public_id: string; count: number }>(
      `SELECT s.public_id, COUNT(v.id)::int AS count
       FROM videos v JOIN submissions s ON s.id = v.submission_id
       GROUP BY s.public_id ORDER BY s.public_id`,
    );
    assert.deepEqual(
      counts.rows.map((row) => row.count),
      [25, 25],
    );
    assert.notEqual(counts.rows[0]?.public_id, counts.rows[1]?.public_id);
  });
});

async function reserveBatch(submissionId: string, count: number) {
  for (let index = 0; index < count; index += 1) {
    await reserveUpload({
      submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "walk.mp4",
      relativePath: "walk.mp4",
      category: "video",
      size: 1024,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000 * 1024 * 1024,
    });
  }
}