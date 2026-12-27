import { getPool } from "@/server/db/pool";
import { decryptJson, encryptJson } from "@/server/security/secret";
import { S3CompatibleStorage } from "@/server/storage/adapters/s3";
import { readMultipartPartSize, readObjectStoreConfig, readUploadConcurrency } from "@/server/storage/config";
import { currentStorage } from "@/server/storage/runtime";
import { getUpload, recordChunk } from "@/server/uploads/sessions";

const URL_TTL = 15 * 60;

type DirectState = { key: string; mode: "single" | "multipart"; uploadId?: string };

export async function directUploadPlan(sessionId: string) {
  const config = readObjectStoreConfig();
  if (config.provider === "local") return null;
  const session = await getUpload(sessionId);
  if (!session) throw new Error("The upload session has expired or does not exist.");
  if (session.driveFileId && session.storageStatus === "uploaded") return null;
  const storage = currentStorage();
  if (!(storage instanceof S3CompatibleStorage)) return null;
  const container = await containerFor(session.internalSubmissionId, session.category);
  if (!container) throw new Error("The submission folder is missing.");
  const key = `${container.replace(/\/$/, "")}/${session.storedName ?? session.originalName}`;
  const partSize = readMultipartPartSize();
  const existing = await readDirectState(sessionId);
  if (session.size <= partSize) {
    const url = await storage.presignPut(key, session.mimeType, URL_TTL);
    await saveDirectState(session.id, { key, mode: "single" });
    return {
      mode: "direct" as const,
      partSize: session.size,
      concurrency: 1,
      putContentType: session.mimeType,
      completed: [] as Array<{ partNumber: number; etag: string }>,
      parts: [{ partNumber: 1, url, start: 0, end: session.size }],
    };
  }
  let uploadId = existing?.mode === "multipart" ? existing.uploadId : undefined;
  if (!uploadId) uploadId = await storage.createMultipart(key, session.mimeType);
  const uploaded = await storage.listUploadedParts(key, uploadId).catch(() => []);
  const completed = uploaded.map((part) => ({ partNumber: part.partNumber, etag: part.etag }));
  const done = new Set(completed.map((part) => part.partNumber));
  const parts = [];
  for (let start = 0, partNumber = 1; start < session.size; start += partSize, partNumber += 1) {
    const end = Math.min(session.size, start + partSize);
    if (done.has(partNumber)) continue;
    parts.push({
      partNumber,
      url: await storage.presignPart(key, uploadId, partNumber, URL_TTL),
      start,
      end,
    });
  }
  await saveDirectState(session.id, { key, mode: "multipart", uploadId });
  await persistCompletedParts(session.id, uploaded);
  return {
    mode: "direct" as const,
    partSize,
    concurrency: readUploadConcurrency(),
    completed,
    parts,
  };
}

export async function completeDirectUpload(sessionId: string, parts: Array<{ partNumber: number; etag: string }>) {
  const session = await getUpload(sessionId);
  if (!session) throw new Error("The upload session has expired or does not exist.");
  if (session.driveFileId && session.storageStatus === "uploaded") return session.driveFileId;
  const state = await readDirectState(sessionId);
  if (!state) throw new Error("The direct upload was not started.");
  const storage = currentStorage();
  if (!(storage instanceof S3CompatibleStorage)) throw new Error("Direct upload is not available.");
  if (state.mode === "multipart") {
    if (!state.uploadId) throw new Error("The multipart upload is missing.");
    const listed = await storage.listUploadedParts(state.key, state.uploadId);
    const merged = mergeParts(listed, parts);
    await storage.completeMultipart(state.key, state.uploadId, merged);
  }
  const info = await storage.stat({ provider: storage.name, id: state.key });
  if (!info || info.size !== session.size) throw new Error("Storage did not confirm the uploaded file.");
  const sha256 = await hashStoredObject(storage.name, state.key);
  await recordChunk(session.id, session.size, state.key, sha256);
  return state.key;
}

export async function abortDirectUpload(sessionId: string) {
  const state = await readDirectState(sessionId);
  if (!state?.uploadId) return;
  const storage = currentStorage();
  if (!(storage instanceof S3CompatibleStorage)) return;
  await storage.abortMultipart(state.key, state.uploadId).catch(() => undefined);
}

async function persistCompletedParts(sessionId: string, parts: Array<{ partNumber: number; etag: string; size: number }>) {
  for (const part of parts) {
    if (part.size <= 0) continue;
    await getPool().query(
      `INSERT INTO upload_parts (upload_session_id, part_number, etag, size_bytes)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (upload_session_id, part_number) DO UPDATE SET etag = EXCLUDED.etag, size_bytes = EXCLUDED.size_bytes`,
      [sessionId, part.partNumber, part.etag, part.size],
    );
  }
}

function mergeParts(
  listed: Array<{ partNumber: number; etag: string }>,
  submitted: Array<{ partNumber: number; etag: string }>,
) {
  const byNumber = new Map<number, string>();
  for (const part of listed) byNumber.set(part.partNumber, part.etag);
  for (const part of submitted) {
    if (part.partNumber > 0 && part.etag) byNumber.set(part.partNumber, part.etag);
  }
  return [...byNumber.entries()].map(([partNumber, etag]) => ({ partNumber, etag }));
}

async function hashStoredObject(provider: string, id: string) {
  const { createHash } = await import("node:crypto");
  const hash = createHash("sha256");
  const stream = await currentStorage().openRead({ provider, id });
  const reader = stream.getReader();
  while (true) {
    const piece = await reader.read();
    if (piece.done) break;
    hash.update(piece.value);
  }
  return hash.digest();
}

async function containerFor(submissionId: number, category: string) {
  const kind = category === "document" ? "documents" : category === "archive" ? "dataset" : "videos";
  const result = await getPool().query<{ provider_container_id: string | null }>(
    "SELECT provider_container_id FROM storage_containers WHERE submission_id = $1 AND kind = $2",
    [submissionId, kind],
  );
  return result.rows[0]?.provider_container_id ?? null;
}

async function saveDirectState(sessionId: string, state: DirectState) {
  await getPool().query(
    "UPDATE upload_sessions SET provider_state_enc = $2, status = 'uploading', updated_at = now() WHERE id = $1",
    [sessionId, encryptJson(state)],
  );
}

async function readDirectState(sessionId: string) {
  const row = await getPool().query<{ provider_state_enc: Buffer | null }>(
    "SELECT provider_state_enc FROM upload_sessions WHERE id = $1",
    [sessionId],
  );
  if (!row.rows[0]?.provider_state_enc) return null;
  return decryptJson<DirectState>(row.rows[0].provider_state_enc);
}
