import { withTransaction } from "@/server/db/tx";

const ANGLES = new Set(["front", "side", "rear", "multiple", "unknown", "left_side", "right_side", "lateral"]);
const GAITS = new Set(["walk", "trot", "run", "other", "unknown"]);

export async function reviewClassification(input: {
  videoPublicId: string;
  action: "accept" | "correct" | "unusable" | "unknown";
  cameraAngle?: string;
  gait?: string;
  notes?: string;
  adminId: number;
}) {
  return withTransaction(async (client) => {
    const video = await client.query<{
      id: string;
      review_status: string;
      camera_angle_code: string | null;
      gait_type_code: string | null;
    }>(
      `SELECT id::text, review_status, camera_angle_code, gait_type_code FROM videos WHERE public_id = $1 FOR UPDATE`,
      [input.videoPublicId],
    );
    const row = video.rows[0];
    if (!row) throw new Error("The video does not exist.");
    const latest = await client.query<{
      id: string;
      camera_angle: string | null;
      gait: string | null;
      quality: string | null;
    }>(
      `SELECT id::text, camera_angle, gait, quality FROM video_ai_analyses
       WHERE video_id = $1 AND status = 'succeeded' ORDER BY id DESC LIMIT 1`,
      [row.id],
    );
    const prediction = latest.rows[0];
    const cameraAngle = normalizeAngle(input.action === "accept" ? prediction?.camera_angle : input.cameraAngle);
    const gait = normalizeGait(input.action === "accept" ? prediction?.gait : input.gait);
    const reviewStatus = input.action === "accept" ? "accepted" : input.action === "correct" ? "corrected" : input.action;
    await client.query(
      `INSERT INTO video_classification_reviews (
         video_id, analysis_id, review_status, human_camera_angle, human_gait, human_quality, notes, decided_by, decided_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), now())
       ON CONFLICT (video_id) DO UPDATE SET
         analysis_id = EXCLUDED.analysis_id,
         review_status = EXCLUDED.review_status,
         human_camera_angle = EXCLUDED.human_camera_angle,
         human_gait = EXCLUDED.human_gait,
         human_quality = EXCLUDED.human_quality,
         notes = EXCLUDED.notes,
         decided_by = EXCLUDED.decided_by,
         decided_at = now(),
         updated_at = now()`,
      [
        row.id,
        prediction?.id ?? null,
        reviewStatus,
        cameraAngle,
        gait,
        input.action === "unusable" ? "unusable" : prediction?.quality ?? null,
        input.notes?.trim() ?? "",
        input.adminId,
      ],
    );
    if (cameraAngle && cameraAngle !== "unknown") {
      await client.query(
        `UPDATE videos SET camera_angle_code = $2, camera_angle_status = 'provided', updated_at = now() WHERE id = $1`,
        [row.id, cameraAngle === "multiple" ? "multiple" : cameraAngle],
      );
    }
    if (gait && gait !== "unknown") {
      await client.query(
        `UPDATE videos SET gait_type_code = $2, gait_type_status = 'provided', updated_at = now() WHERE id = $1`,
        [row.id, gait],
      );
    }
    if (input.action === "unusable") {
      await client.query(
        `UPDATE videos SET video_quality_code = 'unusable', video_quality_status = 'provided', updated_at = now() WHERE id = $1`,
        [row.id],
      );
    }
    await client.query(
      `INSERT INTO video_classification_history (video_id, actor_type, actor_id, action, before, after)
       VALUES ($1, 'admin', $2, $3, $4::jsonb, $5::jsonb)`,
      [
        row.id,
        String(input.adminId),
        `classification.${input.action}`,
        JSON.stringify({ cameraAngle: row.camera_angle_code, gait: row.gait_type_code, reviewStatus: row.review_status }),
        JSON.stringify({ cameraAngle, gait, classificationReview: reviewStatus, approvalUnchanged: row.review_status }),
      ],
    );
    return { videoId: input.videoPublicId, reviewStatus: row.review_status, classificationReview: reviewStatus };
  });
}

function normalizeAngle(value: string | null | undefined) {
  const angle = (value ?? "").trim().toLowerCase().replaceAll(" ", "_");
  if (!angle) return null;
  if (!ANGLES.has(angle)) throw new Error("Choose a supported camera angle.");
  return angle;
}

function normalizeGait(value: string | null | undefined) {
  const gait = (value ?? "").trim().toLowerCase();
  if (!gait) return null;
  if (gait === "walking") return "walk";
  if (gait === "trotting") return "trot";
  if (gait === "running") return "run";
  if (!GAITS.has(gait)) throw new Error("Choose a supported gait.");
  return gait;
}
