import { getPool } from "@/server/db/pool";

export async function videoBelongsToSubmission(videoPublicId: string, submissionPublicId: string) {
  if (!videoPublicId || !submissionPublicId) return false;
  const row = await getPool().query(
    `SELECT 1 FROM videos v JOIN submissions s ON s.id = v.submission_id
     WHERE v.public_id = $1 AND s.public_id = $2`,
    [videoPublicId, submissionPublicId],
  );
  return Boolean(row.rowCount);
}

export async function recordBelongsToSubmission(kind: "video" | "document", publicId: string, submissionPublicId: string) {
  if (!publicId || !submissionPublicId) return false;
  const table = kind === "document" ? "documents" : "videos";
  const row = await getPool().query(
    `SELECT 1 FROM ${table} files JOIN submissions s ON s.id = files.submission_id
     WHERE files.public_id = $1 AND s.public_id = $2`,
    [publicId, submissionPublicId],
  );
  return Boolean(row.rowCount);
}

export async function dogEntryBelongsToSubmission(entryId: number, submissionPublicId: string) {
  if (!Number.isInteger(entryId) || entryId <= 0 || !submissionPublicId) return false;
  const row = await getPool().query(
    `SELECT 1 FROM dog_entries de JOIN submissions s ON s.id = de.submission_id
     WHERE de.id = $1 AND s.public_id = $2`,
    [entryId, submissionPublicId],
  );
  return Boolean(row.rowCount);
}
