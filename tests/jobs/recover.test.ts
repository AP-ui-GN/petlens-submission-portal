import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { probeVideo, runClaimedJob } from "../../src/server/jobs/handlers";
import { recoverStuckJobs, requeueFailedJob } from "../../src/server/jobs/queue";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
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

  it("stores the fields returned by a real probe", async () => {
    await resetDatabase();
    const created = await sampleSubmission("probe-store");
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
    const video = await getPool().query<{ id: string }>("SELECT id::text FROM videos WHERE client_file_key = $1", [key]);
    await probeVideo(Number(video.rows[0]?.id), async () => ({
      version: "ffprobe test",
      raw: { format: { duration: "1.5" } },
      durationMs: 1500,
      width: 160,
      height: 120,
      frameRateNum: 30,
      frameRateDen: 1,
      fpsAverage: 30,
      videoCodec: "h264",
      audioCodec: null,
      containerFormat: "mov,mp4,m4a,3gp,3g2,mj2",
      bitRate: 1000,
    }));
    const metadata = await getPool().query<{ status: string; width: number; video_codec: string }>(
      "SELECT status, width, video_codec FROM video_technical_metadata WHERE video_id = $1",
      [video.rows[0]?.id],
    );
    assert.equal(metadata.rows[0]?.status, "succeeded");
    assert.equal(metadata.rows[0]?.width, 160);
    assert.equal(metadata.rows[0]?.video_codec, "h264");
  });

  it("does not mark a probe successful when the stored file cannot be inspected", async () => {
    await resetDatabase();
    const created = await sampleSubmission("probe-missing");
    const key = crypto.randomUUID();
    const session = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: key,
      name: "clip.mp4",
      relativePath: "clip.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    await recordChunk(session.id, 4, "local-clip");
    const video = await getPool().query<{ id: string }>("SELECT id::text FROM videos WHERE client_file_key = $1", [key]);
    await assert.rejects(() => probeVideo(Number(video.rows[0]?.id)), /unavailable/);
    const metadata = await getPool().query<{ status: string }>("SELECT status FROM video_technical_metadata WHERE video_id = $1", [video.rows[0]?.id]);
    assert.equal(metadata.rows[0]?.status, "failed");
    const queued = await getPool().query<{ count: string }>("SELECT COUNT(*)::text AS count FROM jobs WHERE kind = 'video.probe'");
    assert.equal(queued.rows[0]?.count, "1");
  });

  it("does not mark an unfinished archive as extracted", async () => {
    await resetDatabase();
    const created = await sampleSubmission("archive-job");
    const submission = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [created.submissionId]);
    const archive = await getPool().query<{ id: string }>(
      "INSERT INTO archives (submission_id, client_file_key, status) VALUES ($1, $2, 'failed') RETURNING id::text",
      [submission.rows[0]?.id, crypto.randomUUID()],
    );
    const job = await getPool().query<{ id: string }>(
      "INSERT INTO jobs (kind, payload) VALUES ('archive.extract', $1::jsonb) RETURNING id::text",
      [JSON.stringify({ archiveId: Number(archive.rows[0]?.id) })],
    );
    await getPool().query(
      "UPDATE jobs SET status = 'running', lease_owner = 'test-owner', lease_expires_at = now() + interval '2 minutes', attempts = 1 WHERE id = $1",
      [job.rows[0]?.id],
    );
    await runClaimedJob({
      id: Number(job.rows[0]?.id),
      kind: "archive.extract",
      payload: { archiveId: Number(archive.rows[0]?.id) },
      leaseOwner: "test-owner",
    });
    const status = await getPool().query<{ status: string }>("SELECT status FROM archives WHERE id = $1", [archive.rows[0]?.id]);
    assert.equal(status.rows[0]?.status, "failed");
    const jobStatus = await getPool().query<{ status: string }>("SELECT status FROM jobs WHERE id = $1", [job.rows[0]?.id]);
    assert.equal(jobStatus.rows[0]?.status, "queued");
  });
});
