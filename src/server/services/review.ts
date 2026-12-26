import { withTransaction } from "@/server/db/tx";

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
      await client.query("INSERT INTO jobs (kind, payload) VALUES ('storage.organize', $1::jsonb)", [JSON.stringify({ videoId: Number(row.id) })]);
    }
    const collection = input.decision === "approved" ? "approved" : input.decision === "rejected" ? "rejected" : null;
    if (collection) {
      await client.query("UPDATE submissions SET collection_code = $2, updated_at = now() WHERE id = $1", [row.submission_id, collection]);
    }
    await client.query(
      `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, before, after)
       VALUES ('admin', $1, 'video.review', 'video', $2, $3::jsonb, $4::jsonb)`,
      [String(input.adminId), input.videoPublicId, JSON.stringify({ reviewStatus: row.review_status }), JSON.stringify({ reviewStatus: input.decision })],
    );
    return { videoId: input.videoPublicId, reviewStatus: input.decision };
  });
}
