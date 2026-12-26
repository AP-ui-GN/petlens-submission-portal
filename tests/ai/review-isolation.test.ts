import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resetDatabase, sampleSubmission } from "../helpers/db";
import { reserveUpload } from "../../src/server/uploads/sessions";
import { getPool } from "../../src/server/db/pool";
import { reviewClassification } from "../../src/server/ai/review";
import { applySuggestedSort } from "../../src/server/ai/sort";
import { reviewVideo } from "../../src/server/services/review";

describe("AI review isolation", () => {
  it("keeps human corrections and never lets AI change approval status", async () => {
    await resetDatabase();
    const created = await sampleSubmission("ai-review");
    const key = crypto.randomUUID();
    await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: key,
      name: "front.mp4",
      relativePath: "front.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    const video = await getPool().query<{ id: string; public_id: string; review_status: string }>(
      "SELECT id::text, public_id, review_status FROM videos WHERE client_file_key = $1",
      [key],
    );
    const videoId = Number(video.rows[0]?.id);
    await getPool().query(
      `INSERT INTO video_ai_analyses (
         video_id, status, model_id, model_version, inference_method, camera_angle, gait, quality,
         overall_confidence, confidence_band, suggested_collection, finished_at
       ) VALUES ($1, 'succeeded', 'yolov5n-coco', '7.0', 'test', 'side', 'walk', 'usable', 0.4, 'low', 'ai_review', now())`,
      [videoId],
    );
    await applySuggestedSort({ videoId, submissionId: (await submissionId(created.submissionId)), confidenceBand: "low", quality: "usable" });
    const collection = await getPool().query<{ collection_code: string }>("SELECT collection_code FROM submissions WHERE public_id = $1", [created.submissionId]);
    assert.equal(collection.rows[0]?.collection_code, "ai_review");
    const admin = await getPool().query<{ id: string }>(
      "INSERT INTO admin_users (email, display_name, role) VALUES ('ai-reviewer@petlens.test', 'Reviewer', 'admin') RETURNING id",
    );
    const classified = await reviewClassification({
      videoPublicId: video.rows[0]?.public_id ?? "",
      action: "correct",
      cameraAngle: "rear",
      gait: "trot",
      notes: "Human correction",
      adminId: Number(admin.rows[0]?.id),
    });
    assert.equal(classified.reviewStatus, "incoming");
    await applySuggestedSort({ videoId, submissionId: await submissionId(created.submissionId), confidenceBand: "high", quality: "usable" });
    const after = await getPool().query<{ camera_angle_code: string; gait_type_code: string; review_status: string }>(
      "SELECT camera_angle_code, gait_type_code, review_status FROM videos WHERE id = $1",
      [videoId],
    );
    assert.equal(after.rows[0]?.camera_angle_code, "rear");
    assert.equal(after.rows[0]?.gait_type_code, "trot");
    assert.equal(after.rows[0]?.review_status, "incoming");
    await reviewVideo({ videoPublicId: video.rows[0]?.public_id ?? "", decision: "approved", adminId: Number(admin.rows[0]?.id) });
    const approved = await getPool().query<{ review_status: string }>("SELECT review_status FROM videos WHERE id = $1", [videoId]);
    assert.equal(approved.rows[0]?.review_status, "approved");
  });
});

async function submissionId(publicId: string) {
  const row = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [publicId]);
  return Number(row.rows[0]?.id);
}
