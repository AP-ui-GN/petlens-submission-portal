import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { organizeReviewedVideo } from "../../src/server/services/organize";
import { reviewVideo } from "../../src/server/services/review";
import { reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("video organization", () => {
  it("records an approved collection without copying the stored file", async () => {
    await resetDatabase();
    const created = await sampleSubmission("organize");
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
    const video = await getPool().query<{ id: string; public_id: string }>("SELECT id::text, public_id FROM videos WHERE client_file_key = $1", [key]);
    const videoId = Number(video.rows[0]?.id);
    await getPool().query(
      `UPDATE storage_objects SET provider_object_id = 'submissions/local/clip.mp4', status = 'stored', provider = 'local'
       WHERE id = (SELECT storage_object_id FROM videos WHERE id = $1)`,
      [videoId],
    );
    const admin = await getPool().query<{ id: string }>(
      "INSERT INTO admin_users (email, display_name, role) VALUES ('reviewer@petlens.test', 'Reviewer', 'admin') RETURNING id",
    );
    const saved = await reviewVideo({ videoPublicId: video.rows[0]?.public_id ?? "", decision: "approved", reason: "Clear gait.", adminId: Number(admin.rows[0]?.id) });
    assert.equal(saved.reviewStatus, "approved");
    const pending = await getPool().query<{ organization_status: string; jobs: string }>(
      `SELECT v.organization_status, (SELECT COUNT(*)::text FROM jobs WHERE kind = 'storage.organize') AS jobs FROM videos v WHERE v.id = $1`,
      [videoId],
    );
    assert.equal(pending.rows[0]?.organization_status, "pending");
    assert.equal(Number(pending.rows[0]?.jobs), 1);
    const moved = await organizeReviewedVideo(videoId);
    assert.equal(moved.organized, true);
    const again = await organizeReviewedVideo(videoId);
    assert.equal(again.already, true);
    const status = await getPool().query<{ organization_status: string; collection_code: string; provider_object_id: string }>(
      `SELECT v.organization_status, s.collection_code, so.provider_object_id
       FROM videos v
       JOIN submissions s ON s.id = v.submission_id
       JOIN storage_objects so ON so.id = v.storage_object_id
       WHERE v.id = $1`,
      [videoId],
    );
    assert.equal(status.rows[0]?.organization_status, "organized");
    assert.equal(status.rows[0]?.collection_code, "approved");
    assert.equal(status.rows[0]?.provider_object_id, "submissions/local/clip.mp4");
  });
});
