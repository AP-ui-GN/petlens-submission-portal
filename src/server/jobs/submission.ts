import { getPool } from "@/server/db/pool";

export async function submissionPublicIdForJob(kind: string, payload: Record<string, unknown>) {
  if (typeof payload.submissionId === "string" && payload.submissionId) return payload.submissionId;
  if (kind === "drive.organize" || kind === "storage.organize" || kind === "video.probe" || kind === "video.analyze") {
    const videoId = Number(payload.videoId);
    if (!Number.isInteger(videoId)) return null;
    const row = await getPool().query<{ public_id: string }>(
      `SELECT s.public_id FROM videos v JOIN submissions s ON s.id = v.submission_id WHERE v.id = $1`,
      [videoId],
    );
    return row.rows[0]?.public_id ?? null;
  }
  if (kind === "archive.extract") {
    const archiveId = Number(payload.archiveId);
    if (!Number.isInteger(archiveId)) return null;
    const row = await getPool().query<{ public_id: string }>(
      `SELECT s.public_id FROM archives a JOIN submissions s ON s.id = a.submission_id WHERE a.id = $1`,
      [archiveId],
    );
    return row.rows[0]?.public_id ?? null;
  }
  if (kind === "storage.reconcile" || kind === "storage.verify") {
    const storageObjectId = Number(payload.storageObjectId);
    if (!Number.isInteger(storageObjectId)) return null;
    const row = await getPool().query<{ public_id: string }>(
      `SELECT s.public_id
       FROM storage_objects so
       JOIN storage_containers c ON c.id = so.container_id
       JOIN submissions s ON s.id = c.submission_id
       WHERE so.id = $1`,
      [storageObjectId],
    );
    return row.rows[0]?.public_id ?? null;
  }
  return null;
}
