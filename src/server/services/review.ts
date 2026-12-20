import { withTransaction } from "@/server/db/tx";
import { enqueueSheetSync } from "@/server/google/sync-queue";

export async function reviewVideo(input: { videoPublicId: string; decision: "approved" | "rejected" | "testing" | "on_hold"; reason?: string; adminId: number }) {
  return withTransaction(async (client) => {
    const video = await client.query<{ id: string; submission_id: string; review_status: string }>(
      "SELECT id, submission_id, review_status FROM videos WHERE public_id = $1 FOR UPDATE",
      [input.videoPublicId],
    );
    const row = video.rows[0];
    if (!row) throw new Error("The video does not exist.");
    await client.query(
      `INSERT INTO review_decisions (video_id, decision, reason, decided_by) VALUES ($1, $2, $3, $4)`,
      [row.id, input.decision, input.reason ?? null, input.adminId],
    );
    const organize = input.decision === "approved" || input.decision === "rejected";
    await client.query(
      "UPDATE videos SET review_status = $2, organization_status = CASE WHEN $3 THEN 'pending' ELSE organization_status END, updated_at = now() WHERE id = $1",
      [row.id, input.decision, organize],
    );
    if (organize) {
      await client.query("INSERT INTO jobs (kind, payload) VALUES ('drive.organize', $1::jsonb)", [JSON.stringify({ videoId: Number(row.id) })]);
    }
    await client.query(
      `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, before, after)
       VALUES ('admin', $1, 'video.review', 'video', $2, $3::jsonb, $4::jsonb)`,
      [String(input.adminId), input.videoPublicId, JSON.stringify({ reviewStatus: row.review_status }), JSON.stringify({ reviewStatus: input.decision })],
    );
    await client.query(
      `INSERT INTO sheet_sync_state (entity_type, entity_id, tab, desired_version, status)
       VALUES ('video', $1, 'VIDEO INVENTORY', 1, 'pending')
       ON CONFLICT (entity_type, entity_id, tab)
       DO UPDATE SET desired_version = sheet_sync_state.desired_version + 1, status = 'pending'`,
      [row.id],
    );
    const submission = await client.query<{ public_id: string }>("SELECT public_id FROM submissions WHERE id = $1", [row.submission_id]);
    return { videoId: input.videoPublicId, reviewStatus: input.decision, submissionId: submission.rows[0]?.public_id ?? "" };
  }).then(async (result) => {
    if (result.submissionId) await enqueueSheetSync(result.submissionId);
    return { videoId: result.videoId, reviewStatus: result.reviewStatus };
  });
}
