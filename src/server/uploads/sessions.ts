import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { getDatabase } from "@/server/db";
import { withSubmissionLock } from "@/server/uploads/lock";

const SESSION_MS = 24 * 60 * 60 * 1000;

export type UploadSession = {
  id: string;
  submissionId: string;
  idempotencyKey: string;
  originalName: string;
  relativePath: string;
  category: string;
  size: number;
  mimeType: string;
  storageStatus: string;
  driveFileId: string | null;
  driveSessionUrl: string | null;
  uploadedBytes: number;
  error: string | null;
  expiresAt: string;
  tempPath: string | null;
};

type SessionRow = {
  id: string;
  submission_id: string;
  idempotency_key: string;
  original_name: string;
  relative_path: string;
  category: string;
  size: number;
  mime_type: string;
  storage_status: string;
  drive_file_id: string | null;
  drive_session_url: string | null;
  uploaded_bytes: number;
  error: string | null;
  expires_at: string;
  temp_path: string | null;
};

function mapRow(row: SessionRow): UploadSession {
  return {
    id: row.id,
    submissionId: row.submission_id,
    idempotencyKey: row.idempotency_key,
    originalName: row.original_name,
    relativePath: row.relative_path,
    category: row.category,
    size: row.size,
    mimeType: row.mime_type,
    storageStatus: row.storage_status,
    driveFileId: row.drive_file_id,
    driveSessionUrl: row.drive_session_url,
    uploadedBytes: row.uploaded_bytes,
    error: row.error,
    expiresAt: row.expires_at,
    tempPath: row.temp_path,
  };
}

export function purgeExpiredSessions(db: DatabaseSync = getDatabase(), now = new Date()) {
  db.prepare("DELETE FROM files WHERE expires_at < ? AND storage_status != 'uploaded'").run(now.toISOString());
}

export async function reserveUpload(input: {
  db?: DatabaseSync;
  submissionId: string;
  idempotencyKey: string;
  name: string;
  relativePath: string;
  category: string;
  size: number;
  mimeType: string;
  maxSubmissionBytes: number;
  storedBytes: number;
  now?: Date;
}) {
  const db = input.db ?? getDatabase();
  const now = input.now ?? new Date();
  purgeExpiredSessions(db, now);
  return withSubmissionLock(input.submissionId, async () => {
    const existing = db.prepare("SELECT * FROM files WHERE idempotency_key = ?").get(input.idempotencyKey) as SessionRow | undefined;
    if (existing) {
      if (existing.expires_at < now.toISOString() && existing.storage_status !== "uploaded") {
        db.prepare("DELETE FROM files WHERE id = ?").run(existing.id);
      } else {
        return mapRow(existing);
      }
    }
    const reservedRow = db.prepare("SELECT COALESCE(SUM(size), 0) AS total FROM files WHERE submission_id = ? AND storage_status != 'uploaded'").get(input.submissionId) as { total: number };
    const reserved = Number(reservedRow?.total ?? 0);
    if (input.storedBytes + reserved + input.size > input.maxSubmissionBytes) {
      throw new Error("This file would make the submission larger than the upload limit.");
    }
    const id = `upl-${randomBytes(8).toString("hex")}`;
    const expires = new Date(now.getTime() + SESSION_MS).toISOString();
    db.prepare(
      `INSERT INTO files (
        id, submission_id, idempotency_key, original_name, relative_path, category, size, mime_type,
        storage_status, uploaded_bytes, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'uploading', 0, ?)`,
    ).run(id, input.submissionId, input.idempotencyKey, input.name, input.relativePath, input.category, input.size, input.mimeType, expires);
    return mapRow(db.prepare("SELECT * FROM files WHERE id = ?").get(id) as SessionRow);
  });
}

export function saveDriveSession(db: DatabaseSync, id: string, sessionUrl: string) {
  db.prepare("UPDATE files SET drive_session_url = ? WHERE id = ? AND drive_file_id IS NULL").run(sessionUrl, id);
}

export function recordChunk(db: DatabaseSync, id: string, uploadedBytes: number, fileId?: string) {
  if (fileId) {
    db.prepare(
      "UPDATE files SET uploaded_bytes = ?, drive_file_id = ?, storage_status = 'uploaded', upload_date = ?, error = NULL WHERE id = ?",
    ).run(uploadedBytes, fileId, new Date().toISOString(), id);
    return;
  }
  db.prepare("UPDATE files SET uploaded_bytes = ?, storage_status = 'uploading', error = NULL WHERE id = ?").run(uploadedBytes, id);
}

export function markUploadFailed(db: DatabaseSync, id: string, error: string) {
  db.prepare("UPDATE files SET storage_status = 'failed', error = ? WHERE id = ? AND storage_status != 'uploaded'").run(error, id);
}

export function getUpload(db: DatabaseSync, id: string) {
  const row = db.prepare("SELECT * FROM files WHERE id = ?").get(id) as SessionRow | undefined;
  return row ? mapRow(row) : null;
}

export function listUploads(db: DatabaseSync, submissionId: string) {
  const rows = db.prepare("SELECT * FROM files WHERE submission_id = ?").all(submissionId) as SessionRow[];
  return rows.map(mapRow);
}

/** Client-visible session. The Drive session URL stays on the server. */
export function publicUpload(session: UploadSession) {
  return {
    uploadId: session.id,
    name: session.originalName,
    size: session.size,
    uploadedBytes: session.uploadedBytes,
    status: session.storageStatus,
    fileId: session.driveFileId,
    complete: session.storageStatus === "uploaded" && Boolean(session.driveFileId),
  };
}
