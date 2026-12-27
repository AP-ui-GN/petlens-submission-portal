import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { claimJobs, recoverStuckJobs } from "../../src/server/jobs/queue";
import { updateVideoMetadata } from "../../src/server/services/identity";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("independent audit reproductions", () => {
  it("reproduces a later claimed job becoming reclaimable while an earlier job is still running", async () => {
    await resetDatabase();
    await getPool().query("INSERT INTO jobs (kind, payload) VALUES ('sheets.sync', '{\"n\":1}'), ('sheets.sync', '{\"n\":2}')");
    const claimed = await claimJobs(2, "worker-a");
    assert.equal(claimed.length, 2);
    await getPool().query(
      "UPDATE jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1",
      [claimed[1]?.id],
    );
    await recoverStuckJobs();
    const second = await getPool().query<{ status: string; lease_owner: string | null }>(
      "SELECT status, lease_owner FROM jobs WHERE id = $1",
      [claimed[1]?.id],
    );
    assert.equal(second.rows[0]?.status, "queued");
    const stolen = await claimJobs(1, "worker-b");
    assert.equal(stolen[0]?.id, claimed[1]?.id);
    const first = await getPool().query<{ status: string }>("SELECT status FROM jobs WHERE id = $1", [claimed[0]?.id]);
    assert.equal(first.rows[0]?.status, "running");
  });

  it("claims only the job the worker is about to run", async () => {
    await resetDatabase();
    await getPool().query("INSERT INTO jobs (kind, payload) VALUES ('upload.expire', '{}'), ('upload.expire', '{}')");
    const { workerOnce } = await import("../../src/server/jobs/handlers");
    const ran = await workerOnce();
    assert.equal(ran, 2);
    const rows = await getPool().query<{ status: string; lease_owner: string | null }>("SELECT status, lease_owner FROM jobs ORDER BY id");
    assert.deepEqual(rows.rows.map((row) => row.status), ["succeeded", "succeeded"]);
    assert.equal(rows.rows.every((row) => row.lease_owner == null), true);
  });

  it("reproduces finalize metadata accepting provided status without a value", async () => {
    await resetDatabase();
    const created = await sampleSubmission("audit-meta");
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
    await recordChunk(session.id, 4, "drive-file");
    const submission = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [created.submissionId]);
    await assert.rejects(
      () => updateVideoMetadata(Number(submission.rows[0]?.id), key, { gaitTypeStatus: "provided", gaitTypeCode: null }),
      /marked provided but has no value/,
    );
    const row = await getPool().query<{ gait_type_status: string; gait_type_code: string | null }>(
      "SELECT gait_type_status, gait_type_code FROM videos WHERE client_file_key = $1",
      [key],
    );
    assert.equal(row.rows[0]?.gait_type_status, "not_provided");
    assert.equal(row.rows[0]?.gait_type_code, null);
  });
});
