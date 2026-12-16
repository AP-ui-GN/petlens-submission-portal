import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { probeVideo } from "../../src/server/jobs/handlers";
import { recoverStuckJobs, requeueFailedJob } from "../../src/server/jobs/queue";
import { reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("worker recovery", () => {
  it("returns a stuck running job to the queue and lets an operator retry a failed job", async () => {
    await resetDatabase();
    const stuck = await getPool().query<{ id: string }>(
      `INSERT INTO jobs (kind, payload, status, locked_at) VALUES ('sheets.sync', '{}', 'running', now() - interval '1 hour') RETURNING id`,
    );
    const failed = await getPool().query<{ id: string }>(
      `INSERT INTO jobs (kind, payload, status, attempts, max_attempts) VALUES ('sheets.sync', '{}', 'failed', 8, 8) RETURNING id`,
    );
    await recoverStuckJobs();
    const stuckStatus = await getPool().query("SELECT status FROM jobs WHERE id = $1", [stuck.rows[0]?.id]);
    assert.equal(stuckStatus.rows[0]?.status, "queued");
    assert.equal(await requeueFailedJob(Number(failed.rows[0]?.id)), true);
    const failedStatus = await getPool().query("SELECT status FROM jobs WHERE id = $1", [failed.rows[0]?.id]);
    assert.equal(failedStatus.rows[0]?.status, "queued");
  });

  it("records a failed probe and reports the failure", async () => {
    await resetDatabase();
    const created = await sampleSubmission("probe");
    const key = crypto.randomUUID();
    await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: key,
      name: "clip.mp4",
      relativePath: "clip.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    const video = await getPool().query<{ id: string }>(
      "SELECT v.id::text FROM videos v WHERE v.client_file_key = $1",
      [key],
    );
    const videoId = Number(video.rows[0]?.id);
    await assert.rejects(() => probeVideo(videoId, async () => {
      throw new Error("ffprobe failed");
    }), /ffprobe failed/);
    const metadata = await getPool().query<{ status: string }>("SELECT status FROM video_technical_metadata WHERE video_id = $1", [videoId]);
    assert.equal(metadata.rows[0]?.status, "failed");
  });
});
