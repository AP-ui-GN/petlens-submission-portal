import { getPool } from "@/server/db/pool";

/** Records the review destination in the database. Files stay in their submission prefix. */
export async function organizeReviewedVideo(videoId: number, _fetchImpl?: typeof fetch) {
  const video = await getPool().query<{
    review_status: string;
    organization_status: string;
    provider_object_id: string | null;
    submission_id: string;
  }>(
    `SELECT v.review_status, v.organization_status, so.provider_object_id, v.submission_id::text
     FROM videos v
     LEFT JOIN storage_objects so ON so.id = v.storage_object_id
     WHERE v.id = $1`,
    [videoId],
  );
  const row = video.rows[0];
  if (!row) throw new Error("The video does not exist.");
  if (row.organization_status === "organized") return { organized: true, already: true };
  if (row.review_status !== "approved" && row.review_status !== "rejected") return { organized: false, already: false };
  if (!row.provider_object_id) throw new Error("The video has no stored file.");
  const collection = row.review_status === "approved" ? "approved" : "rejected";
  await getPool().query("UPDATE submissions SET collection_code = $2, updated_at = now() WHERE id = $1", [row.submission_id, collection]);
  await getPool().query("UPDATE videos SET organization_status = 'organized', updated_at = now() WHERE id = $1", [videoId]);
  return { organized: true, already: false };
}
