import { getPool } from "@/server/db/pool";

/** Logical sorting only. Files stay in their submission prefix. Approval is never changed here. */
export async function applySuggestedSort(input: {
  videoId: number;
  submissionId: number;
  confidenceBand: string;
  quality: string;
}) {
  const submission = await getPool().query<{ collection_code: string; submission_kind: string; review_locked: boolean }>(
    `SELECT s.collection_code, s.submission_kind,
            EXISTS (
              SELECT 1 FROM videos v
              WHERE v.submission_id = s.id AND v.review_status IN ('approved', 'rejected')
            ) AS review_locked
     FROM submissions s WHERE s.id = $1`,
    [input.submissionId],
  );
  const row = submission.rows[0];
  if (!row || row.review_locked) return;
  if (row.collection_code === "approved" || row.collection_code === "rejected" || row.collection_code === "archived") return;
  const needsReview = input.confidenceBand !== "high" || input.quality !== "usable";
  if (!needsReview) return;
  const next = row.submission_kind === "owner" ? "owner" : "ai_review";
  if (row.submission_kind === "owner") {
    await getPool().query(
      `UPDATE submissions SET collection_code = 'owner', updated_at = now() WHERE id = $1 AND collection_code NOT IN ('approved', 'rejected', 'archived')`,
      [input.submissionId],
    );
    return;
  }
  await getPool().query(
    `UPDATE submissions SET collection_code = $2, updated_at = now()
     WHERE id = $1 AND collection_code IN ('incoming', 'ai_review', 'institutional')`,
    [input.submissionId, next],
  );
}
