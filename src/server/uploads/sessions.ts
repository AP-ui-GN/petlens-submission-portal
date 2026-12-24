import type { PoolClient } from "pg";
import { isUuid } from "@/lib/ids";
import { fileExtension } from "@/lib/research-files";
import { getPool } from "@/server/db/pool";
import { withTransaction } from "@/server/db/tx";
import { decryptJson, encryptJson } from "@/server/security/secret";
import { storedObjectName } from "@/server/storage/naming";
import { dailyByteLimit } from "@/server/services/submissions";
import { enqueueSheetSyncIfFinalized } from "@/server/google/sync-queue";

const SESSION_MS = 24 * 60 * 60 * 1000;

export type UploadSession = {
  id: string;
  submissionId: string;
  internalSubmissionId: number;
  idempotencyKey: string;
  clientFileKey: string;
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
  storedName: string | null;
  storageObjectId: number | null;
  providerConfirmedBytes: number;
  sourceArchiveKey: string | null;
};

type SessionRow = {
  id: string;
  public_id: string;
  submission_id: string;
  client_file_key: string;
  original_filename: string;
  relative_path: string;
  kind: string;
  planned_size: string;
  mime_type: string;
  status: string;
  provider_object_id: string | null;
  provider_state_enc: Buffer | null;
  uploaded_bytes: string;
  last_error: string | null;
  expires_at: Date;
  stored_name: string | null;
  storage_object_id: string | null;
  provider_confirmed_bytes: string;
  source_archive_key?: string | null;
};

function containerKind(kind: string) {
  if (kind === "document") return "documents";
  if (kind === "archive") return "dataset";
  return "videos";
}

async function attachContainer(client: PoolClient, storageObjectId: string, submissionId: string, kind: string) {
  await client.query(
    `UPDATE storage_objects
     SET container_id = containers.id
     FROM storage_containers containers
     WHERE storage_objects.id = $1
       AND storage_objects.container_id IS NULL
       AND containers.submission_id = $2
       AND containers.kind = $3`,
    [storageObjectId, submissionId, containerKind(kind)],
  );
}

function mapRow(row: SessionRow): UploadSession {
  let driveSessionUrl: string | null = null;
  if (row.provider_state_enc) {
    try {
      const state = decryptJson<{ driveSessionUrl?: string }>(row.provider_state_enc);
      driveSessionUrl = state.driveSessionUrl ?? null;
    } catch {
      driveSessionUrl = null;
    }
  }
  const status = row.status === "completed" ? "uploaded" : row.status === "reserved" ? "uploading" : row.status;
  return {
    id: row.id,
    submissionId: row.public_id,
    internalSubmissionId: Number(row.submission_id),
    idempotencyKey: row.client_file_key,
    clientFileKey: row.client_file_key,
    originalName: row.original_filename,
    relativePath: row.relative_path,
    category: row.kind,
    size: Number(row.planned_size),
    mimeType: row.mime_type,
    storageStatus: status,
    driveFileId: row.provider_object_id,
    driveSessionUrl,
    uploadedBytes: Number(row.uploaded_bytes),
    error: row.last_error,
    expiresAt: new Date(row.expires_at).toISOString(),
    tempPath: null,
    storedName: row.stored_name,
    storageObjectId: row.storage_object_id ? Number(row.storage_object_id) : null,
    providerConfirmedBytes: Number(row.provider_confirmed_bytes ?? 0),
    sourceArchiveKey: row.source_archive_key ?? null,
  };
}

const SESSION_SQL = `
  SELECT u.id, s.public_id, u.submission_id, u.client_file_key, u.original_filename, u.relative_path,
         u.kind, u.planned_size, u.mime_type, u.status, u.provider_object_id, u.provider_state_enc,
         u.uploaded_bytes, u.last_error, u.expires_at, u.stored_name, u.storage_object_id, u.provider_confirmed_bytes
  FROM upload_sessions u
  JOIN submissions s ON s.id = u.submission_id
`;

export async function purgeExpiredSessions(now = new Date()) {
  await withTransaction(async (client) => {
    const expired = await client.query<{ id: string; submission_id: string; planned_size: string; status: string }>(
      `SELECT id, submission_id, planned_size, status FROM upload_sessions
       WHERE expires_at < $1 AND status IN ('reserved', 'uploading', 'failed')
       FOR UPDATE`,
      [now.toISOString()],
    );
    for (const row of expired.rows) {
      await client.query("UPDATE upload_sessions SET status = 'expired', updated_at = now() WHERE id = $1", [row.id]);
      await client.query(
        "UPDATE submissions SET reserved_bytes = GREATEST(reserved_bytes - $2, 0) WHERE id = $1",
        [row.submission_id, Number(row.planned_size)],
      );
    }
  });
}

export async function reserveUpload(input: {
  submissionId: string;
  clientFileKey?: string;
  idempotencyKey?: string;
  name: string;
  relativePath: string;
  category: string;
  size: number;
  mimeType: string;
  maxSubmissionBytes: number;
  storedBytes?: number;
  now?: Date;
}) {
  const clientFileKey = input.clientFileKey ?? input.idempotencyKey ?? "";
  if (!isUuid(clientFileKey)) throw new Error("Each file needs its own id. Nothing was saved.");
  const kind = input.category === "archive" ? "archive" : input.category === "document" ? "document" : "video";
  await purgeExpiredSessions(input.now);
  return withTransaction(async (client) => {
    const submission = await client.query<{ id: string; reserved_bytes: string; stored_bytes: string; intake_status: string }>(
      "SELECT id, reserved_bytes, stored_bytes, intake_status FROM submissions WHERE public_id = $1 FOR UPDATE",
      [input.submissionId],
    );
    const row = submission.rows[0];
    if (!row) throw new Error("The submission id is missing.");
    if (row.intake_status === "finalized") throw new Error("This submission is finalized. Nothing was changed.");
    const existing = await client.query<SessionRow>(`${SESSION_SQL} WHERE u.submission_id = $1 AND u.client_file_key = $2`, [
      row.id,
      clientFileKey,
    ]);
    if (existing.rows[0]) {
      const current = existing.rows[0];
      if (current.storage_object_id) await attachContainer(client, current.storage_object_id, row.id, current.kind);
      if (current.status === "expired" || current.status === "aborted") {
        const size = Number(current.planned_size);
        if (Number(row.stored_bytes) + Number(row.reserved_bytes) + size > input.maxSubmissionBytes) {
          throw new Error("This file would make the submission larger than the upload limit.");
        }
        await client.query("UPDATE submissions SET reserved_bytes = reserved_bytes + $2 WHERE id = $1", [row.id, size]);
        const expires = new Date((input.now ?? new Date()).getTime() + SESSION_MS);
        await client.query(
          "UPDATE upload_sessions SET status = 'uploading', expires_at = $2, last_error = NULL, updated_at = now() WHERE id = $1",
          [current.id, expires.toISOString()],
        );
      }
      const reloaded = await client.query<SessionRow>(`${SESSION_SQL} WHERE u.id = $1`, [current.id]);
      const revived = reloaded.rows[0];
      if (!revived) throw new Error("The upload was not started.");
      return mapRow(revived);
    }
    const reserved = Number(row.reserved_bytes);
    const stored = Number(row.stored_bytes);
    if (stored + reserved + input.size > input.maxSubmissionBytes) {
      throw new Error("This file would make the submission larger than the upload limit.");
    }
    const daily = await client.query<{ bytes: string }>(
      `INSERT INTO storage_daily_usage (day, bytes) VALUES (CURRENT_DATE, $1)
       ON CONFLICT (day) DO UPDATE SET bytes = storage_daily_usage.bytes + EXCLUDED.bytes
       WHERE storage_daily_usage.bytes + EXCLUDED.bytes <= $2
       RETURNING bytes`,
      [input.size, dailyByteLimit()],
    );
    if (!daily.rows[0]) throw new Error("The daily upload limit has been reached. Try again tomorrow.");
    const storage = await client.query<{ id: string }>(
      `INSERT INTO storage_objects (provider, stored_name, original_filename, size_bytes, mime_type, file_extension, status)
       VALUES ('gdrive', 'pending', $1, $2, $3, $4, 'pending')
       RETURNING id`,
      [input.name, input.size, input.mimeType, fileExtension(input.name)],
    );
    const storageObjectId = storage.rows[0]?.id;
    let publicFileId = "";
    if (kind === "video") {
      const video = await client.query<{ public_id: string }>(
        `INSERT INTO videos (submission_id, storage_object_id, client_file_key) VALUES ($1, $2, $3) RETURNING public_id`,
        [row.id, storageObjectId, clientFileKey],
      );
      publicFileId = video.rows[0]?.public_id ?? "";
    } else if (kind === "document") {
      const document = await client.query<{ public_id: string }>(
        `INSERT INTO documents (submission_id, storage_object_id, client_file_key) VALUES ($1, $2, $3) RETURNING public_id`,
        [row.id, storageObjectId, clientFileKey],
      );
      publicFileId = document.rows[0]?.public_id ?? "";
    } else {
      const archive = await client.query<{ id: string }>(
        `INSERT INTO archives (submission_id, storage_object_id, client_file_key) VALUES ($1, $2, $3) RETURNING id`,
        [row.id, storageObjectId, clientFileKey],
      );
      publicFileId = `ARC-${archive.rows[0]?.id ?? "0"}`;
    }
    const storedName = storedObjectName(publicFileId, input.name);
    await client.query("UPDATE storage_objects SET stored_name = $2 WHERE id = $1", [storageObjectId, storedName]);
    const expires = new Date((input.now ?? new Date()).getTime() + SESSION_MS);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO upload_sessions (
         submission_id, client_file_key, kind, storage_object_id, planned_size, status, expires_at,
         original_filename, relative_path, mime_type, stored_name
       ) VALUES ($1, $2, $3, $4, $5, 'reserved', $6, $7, $8, $9, $10)
       RETURNING id`,
      [row.id, clientFileKey, kind, storageObjectId, input.size, expires.toISOString(), input.name, input.relativePath, input.mimeType, storedName],
    );
    await client.query(
      `UPDATE submissions
       SET reserved_bytes = reserved_bytes + $2,
           intake_status = CASE WHEN intake_status = 'finalized' THEN intake_status ELSE 'uploading' END
       WHERE id = $1 AND intake_status <> 'finalized'`,
      [row.id, input.size],
    );
    if (storageObjectId) await attachContainer(client, storageObjectId, row.id, kind);
    const loaded = await client.query<SessionRow>(`${SESSION_SQL} WHERE u.id = $1`, [inserted.rows[0]?.id]);
    const session = loaded.rows[0];
    if (!session) throw new Error("The upload was not started.");
    return mapRow(session);
  });
}

export async function saveDriveSession(id: string, sessionUrl: string) {
  await getPool().query(
    "UPDATE upload_sessions SET provider_state_enc = $2, status = 'uploading', updated_at = now() WHERE id = $1 AND status <> 'completed'",
    [id, encryptJson({ driveSessionUrl: sessionUrl })],
  );
}

export async function clearDriveSession(id: string) {
  await getPool().query(
    "UPDATE upload_sessions SET provider_state_enc = NULL, provider_confirmed_bytes = 0, updated_at = now() WHERE id = $1 AND status <> 'completed'",
    [id],
  );
}

export async function recordChunk(id: string, uploadedBytes: number, fileId?: string, sha256?: Buffer) {
  await withTransaction(async (client) => {
    const owner = await client.query<{ intake_status: string }>(
      `SELECT s.intake_status
       FROM upload_sessions u
       JOIN submissions s ON s.id = u.submission_id
       WHERE u.id = $1
       FOR UPDATE OF s`,
      [id],
    );
    if (owner.rows[0]?.intake_status === "finalized") {
      throw new Error("This submission is finalized. Nothing was changed.");
    }
    if (!fileId) {
      await client.query(
        "UPDATE upload_sessions SET uploaded_bytes = $2, status = 'uploading', last_error = NULL, updated_at = now() WHERE id = $1 AND status <> 'completed'",
        [id, uploadedBytes],
      );
      return;
    }
    const updated = await client.query<{ submission_id: string; planned_size: string; storage_object_id: string | null; kind: string }>(
      `UPDATE upload_sessions
       SET uploaded_bytes = $2, provider_object_id = $3, status = 'completed', last_error = NULL, updated_at = now()
       WHERE id = $1 AND status <> 'completed'
       RETURNING submission_id, planned_size, storage_object_id, kind`,
      [id, uploadedBytes, fileId],
    );
    const row = updated.rows[0];
    if (!row) return;
    await client.query(
      "UPDATE submissions SET reserved_bytes = GREATEST(reserved_bytes - $2, 0), stored_bytes = stored_bytes + $2 WHERE id = $1",
      [row.submission_id, Number(row.planned_size)],
    );
    if (row.storage_object_id) {
      await client.query(
        `UPDATE storage_objects
         SET status = 'stored', provider_object_id = $2, stored_at = now(), size_bytes = $3, sha256 = COALESCE($4, sha256),
             container_id = COALESCE(container_id, (
               SELECT containers.id
               FROM upload_sessions sessions
               JOIN storage_containers containers ON containers.submission_id = sessions.submission_id
                 AND containers.kind = CASE sessions.kind
                   WHEN 'document' THEN 'documents'
                   WHEN 'archive' THEN 'dataset'
                   ELSE 'videos'
                 END
               WHERE sessions.storage_object_id = storage_objects.id
               LIMIT 1
             ))
         WHERE id = $1`,
        [row.storage_object_id, fileId, uploadedBytes, sha256 ?? null],
      );
    }
    if (row.kind !== "archive") {
      await client.query("DELETE FROM upload_chunks WHERE upload_session_id = $1", [id]);
    }
    if (row.kind === "video" && row.storage_object_id) {
      const video = await client.query<{ id: string }>("SELECT id::text FROM videos WHERE storage_object_id = $1", [row.storage_object_id]);
      if (video.rows[0]?.id) {
        await client.query("INSERT INTO jobs (kind, payload) VALUES ('video.probe', $1::jsonb)", [JSON.stringify({ videoId: Number(video.rows[0].id) })]);
      }
    }
  });
}

export async function releaseArchiveBytes(submissionPublicId: string, clientFileKey: string) {
  const session = await getPool().query<{ id: string }>(
    `SELECT u.id
     FROM upload_sessions u
     JOIN submissions s ON s.id = u.submission_id
     WHERE s.public_id = $1 AND u.client_file_key = $2 AND u.kind = 'archive'`,
    [submissionPublicId, clientFileKey],
  );
  const id = session.rows[0]?.id;
  if (!id) return;
  await withTransaction(async (client) => {
    await client.query("DELETE FROM upload_chunks WHERE upload_session_id = $1", [id]);
    const updated = await client.query<{ submission_id: string }>(
      `UPDATE archives
       SET status = 'extracted', updated_at = now()
       FROM upload_sessions sessions
       WHERE sessions.id = $1 AND archives.storage_object_id = sessions.storage_object_id
       RETURNING archives.submission_id::text`,
      [id],
    );
    if (updated.rows[0]?.submission_id) await enqueueSheetSyncIfFinalized(Number(updated.rows[0].submission_id), client);
  });
}

export async function markArchiveExtractionFailed(submissionPublicId: string, clientFileKey: string) {
  await withTransaction(async (client) => {
    const updated = await client.query<{ submission_id: string }>(
      `UPDATE archives
       SET status = 'failed', updated_at = now()
       FROM upload_sessions sessions
       JOIN submissions s ON s.id = sessions.submission_id
       WHERE s.public_id = $1
         AND sessions.client_file_key = $2
         AND sessions.kind = 'archive'
         AND archives.storage_object_id = sessions.storage_object_id
         AND archives.status <> 'extracted'
       RETURNING archives.submission_id::text`,
      [submissionPublicId, clientFileKey],
    );
    if (updated.rows[0]?.submission_id) await enqueueSheetSyncIfFinalized(Number(updated.rows[0].submission_id), client);
  });
}

export async function markUploadFailed(id: string, error: string) {
  await getPool().query(
    "UPDATE upload_sessions SET status = 'failed', last_error = $2, updated_at = now() WHERE id = $1 AND status <> 'completed'",
    [id, error],
  );
}

export async function getUpload(id: string) {
  const result = await getPool().query<SessionRow>(`${SESSION_SQL} WHERE u.id = $1`, [id]);
  return result.rows[0] ? mapRow(result.rows[0]) : null;
}

export async function listUploads(submissionId: string) {
  const result = await getPool().query<SessionRow>(`${SESSION_SQL} WHERE s.public_id = $1 ORDER BY u.created_at`, [submissionId]);
  const archives = await getPool().query<{ client_file_key: string; source_archive_key: string }>(
    `SELECT files.client_file_key, archives.client_file_key AS source_archive_key
     FROM videos files
     JOIN archives ON archives.id = files.source_archive_id
     JOIN submissions s ON s.id = files.submission_id
     WHERE s.public_id = $1
     UNION ALL
     SELECT files.client_file_key, archives.client_file_key AS source_archive_key
     FROM documents files
     JOIN archives ON archives.id = files.source_archive_id
     JOIN submissions s ON s.id = files.submission_id
     WHERE s.public_id = $1`,
    [submissionId],
  );
  const sourceByKey = new Map(archives.rows.map((row) => [row.client_file_key, row.source_archive_key]));
  return result.rows.map((row) => mapRow({ ...row, source_archive_key: sourceByKey.get(row.client_file_key) ?? null }));
}

export function publicUpload(session: UploadSession) {
  return {
    uploadId: session.id,
    clientFileKey: session.clientFileKey,
    category: session.category,
    name: session.originalName,
    size: session.size,
    uploadedBytes: session.uploadedBytes,
    status: session.storageStatus,
    fileId: session.driveFileId,
    storedName: session.storedName,
    complete: session.storageStatus === "uploaded" && Boolean(session.driveFileId),
    sourceArchiveKey: session.sourceArchiveKey,
    error: session.error,
  };
}

export async function releaseReservation(client: PoolClient, sessionId: string) {
  const row = await client.query<{ submission_id: string; planned_size: string; status: string }>(
    "SELECT submission_id, planned_size, status FROM upload_sessions WHERE id = $1 FOR UPDATE",
    [sessionId],
  );
  const session = row.rows[0];
  if (!session || session.status === "completed" || session.status === "expired") return;
  await client.query("UPDATE upload_sessions SET status = 'aborted', updated_at = now() WHERE id = $1", [sessionId]);
  await client.query("UPDATE submissions SET reserved_bytes = GREATEST(reserved_bytes - $2, 0) WHERE id = $1", [
    session.submission_id,
    Number(session.planned_size),
  ]);
}
