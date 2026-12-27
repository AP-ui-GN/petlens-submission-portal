import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { once } from "node:events";
import type { Readable } from "node:stream";
import { getPool } from "@/server/db/pool";
import { withTransaction } from "@/server/db/tx";
import type { StorageProvider } from "@/server/storage/provider";
import { clearDriveSession, getUpload, recordChunk, saveDriveSession } from "@/server/uploads/sessions";

const STAGE_CHUNK = 1024 * 1024;

export async function acceptDurableChunk(sessionId: string, offset: number, bytes: Buffer) {
  if (bytes.byteLength === 0) throw new Error("The upload chunk was empty.");
  return withTransaction(async (client) => {
    const locked = await client.query<{ uploaded_bytes: string; planned_size: string; status: string }>(
      "SELECT uploaded_bytes, planned_size, status FROM upload_sessions WHERE id = $1 FOR UPDATE",
      [sessionId],
    );
    const session = locked.rows[0];
    if (!session) throw new Error("The upload session has expired or does not exist.");
    if (session.status === "expired" || session.status === "aborted") {
      throw new Error("The upload session has expired. Start it again.");
    }
    const staged = Number(session.uploaded_bytes);
    const planned = Number(session.planned_size);
    if (session.status === "completed") return { uploadedBytes: planned, duplicate: true };
    if (offset + bytes.byteLength < staged || (offset < staged && offset + bytes.byteLength <= staged)) {
      const existing = await client.query<{ bytes: Buffer }>(
        "SELECT bytes FROM upload_chunks WHERE upload_session_id = $1 AND offset_bytes = $2",
        [sessionId, offset],
      );
      if (!existing.rows[0] || !existing.rows[0].bytes.equals(bytes)) {
        throw new Error("This chunk does not match the bytes already stored.");
      }
      return { uploadedBytes: staged, duplicate: true };
    }
    if (offset !== staged) throw new Error("Resume this file from the last confirmed byte.");
    if (offset + bytes.byteLength > planned) throw new Error("The upload chunk goes past the end of the file.");
    await client.query(
      `INSERT INTO upload_chunks (upload_session_id, offset_bytes, size_bytes, bytes) VALUES ($1, $2, $3, $4)`,
      [sessionId, offset, bytes.byteLength, bytes],
    );
    const uploadedBytes = offset + bytes.byteLength;
    await client.query(
      "UPDATE upload_sessions SET uploaded_bytes = $2, status = 'uploading', last_error = NULL, updated_at = now() WHERE id = $1",
      [sessionId, uploadedBytes],
    );
    return { uploadedBytes, duplicate: false };
  });
}

export async function stageLocalFile(sessionId: string, filePath: string) {
  const session = await getUpload(sessionId);
  if (!session) throw new Error("The upload session has expired or does not exist.");
  if (session.uploadedBytes >= session.size) return session.uploadedBytes;
  const size = (await stat(filePath)).size;
  if (size !== session.size) throw new Error("The staged file size does not match the upload.");
  const stream = createReadStream(filePath, { highWaterMark: STAGE_CHUNK, start: session.uploadedBytes });
  let offset = session.uploadedBytes;
  for await (const piece of stream) {
    const bytes = Buffer.isBuffer(piece) ? piece : Buffer.from(piece);
    const accepted = await acceptDurableChunk(sessionId, offset, bytes);
    offset = accepted.uploadedBytes;
  }
  return offset;
}

export async function consumeReadable(sessionId: string, stream: Readable, startOffset = 0) {
  let pending = Buffer.alloc(0);
  let offset = startOffset;
  for await (const piece of stream) {
    const bytes = Buffer.isBuffer(piece) ? piece : Buffer.from(piece);
    pending = pending.byteLength === 0 ? bytes : Buffer.concat([pending, bytes]);
    while (pending.byteLength >= STAGE_CHUNK) {
      const slice = pending.subarray(0, STAGE_CHUNK);
      await acceptDurableChunk(sessionId, offset, Buffer.from(slice));
      offset += STAGE_CHUNK;
      pending = pending.subarray(STAGE_CHUNK);
    }
  }
  if (pending.byteLength > 0) {
    await acceptDurableChunk(sessionId, offset, pending);
    offset += pending.byteLength;
  }
  return offset;
}

export async function materializeStaged(sessionId: string, destPath: string) {
  const output = createWriteStream(destPath);
  let offset = 0;
  while (true) {
    const row = await getPool().query<{ bytes: Buffer }>(
      "SELECT bytes FROM upload_chunks WHERE upload_session_id = $1 AND offset_bytes = $2",
      [sessionId, offset],
    );
    const bytes = row.rows[0]?.bytes;
    if (!bytes) break;
    if (!output.write(bytes)) await once(output, "drain");
    offset += bytes.byteLength;
  }
  output.end();
  await once(output, "finish");
  return offset;
}

export async function hashStaged(sessionId: string) {
  const hash = createHash("sha256");
  let offset = 0;
  while (true) {
    const row = await getPool().query<{ bytes: Buffer }>(
      "SELECT bytes FROM upload_chunks WHERE upload_session_id = $1 AND offset_bytes = $2",
      [sessionId, offset],
    );
    const bytes = row.rows[0]?.bytes;
    if (!bytes) break;
    hash.update(bytes);
    offset += bytes.byteLength;
  }
  if (offset === 0) return null;
  return hash.digest();
}

export async function stagedByteLength(sessionId: string) {
  const row = await getPool().query<{ total: string }>(
    "SELECT COALESCE(SUM(size_bytes), 0)::text AS total FROM upload_chunks WHERE upload_session_id = $1",
    [sessionId],
  );
  return Number(row.rows[0]?.total ?? 0);
}

type PushProvider = Pick<StorageProvider, "name" | "beginUpload" | "uploadChunk"> & {
  capabilities?: Pick<StorageProvider["capabilities"], "uploadChunkMultiple">;
};

export async function pushStagedBytes(input: { sessionId: string; provider: PushProvider; containerId: string }) {
  const session = await getUpload(input.sessionId);
  if (!session) throw new Error("The upload session has expired or does not exist.");
  if (session.driveFileId && session.storageStatus === "uploaded") return { fileId: session.driveFileId, replacedSession: false };
  try {
    const fileId = await streamStaged(session, input.provider, input.containerId, false);
    return { fileId, replacedSession: false };
  } catch {
    await clearDriveSession(session.id);
    const fileId = await streamStaged(session, input.provider, input.containerId, true);
    return { fileId, replacedSession: true };
  }
}

async function streamStaged(
  session: NonNullable<Awaited<ReturnType<typeof getUpload>>>,
  provider: PushProvider,
  containerId: string,
  replace: boolean,
) {
  const current = await getUpload(session.id);
  if (!current) throw new Error("The upload session has expired or does not exist.");
  let state = replace ? null : current.driveSessionUrl;
  let confirmed = replace ? 0 : current.providerConfirmedBytes;
  if (!state) {
    const started = await provider.beginUpload({
      container: { provider: provider.name, id: containerId },
      storedName: current.storedName ?? current.originalName,
      size: current.size,
      mimeType: current.mimeType,
      tags: { submissionId: current.submissionId, clientFileKey: current.clientFileKey },
    });
    state = started.providerState;
    await saveDriveSession(current.id, state);
    confirmed = 0;
    await getPool().query("UPDATE upload_sessions SET provider_confirmed_bytes = 0 WHERE id = $1", [current.id]);
  }
  const hash = createHash("sha256");
  if (confirmed > 0) {
    let hashed = 0;
    while (hashed < confirmed) {
      const row = await getPool().query<{ bytes: Buffer }>(
        "SELECT bytes FROM upload_chunks WHERE upload_session_id = $1 AND offset_bytes = $2",
        [current.id, hashed],
      );
      const bytes = row.rows[0]?.bytes;
      if (!bytes) throw new Error("Staged bytes have a gap.");
      hash.update(bytes);
      hashed += bytes.byteLength;
    }
  }
  let offset = confirmed;
  const multiple = Math.max(1, provider.capabilities?.uploadChunkMultiple ?? 1);
  while (offset < current.size) {
    const parts: Buffer[] = [];
    let gathered = 0;
    while (offset + gathered < current.size && (gathered < multiple || current.size - (offset + gathered) > 0 && gathered === 0)) {
      const row = await getPool().query<{ bytes: Buffer }>(
        "SELECT bytes FROM upload_chunks WHERE upload_session_id = $1 AND offset_bytes = $2",
        [current.id, offset + gathered],
      );
      const bytes = row.rows[0]?.bytes;
      if (!bytes) throw new Error("Staged bytes have a gap.");
      parts.push(bytes);
      gathered += bytes.byteLength;
      if (gathered >= multiple || offset + gathered >= current.size) break;
    }
    const bytes = Buffer.concat(parts);
    hash.update(bytes);
    const pushed = await provider.uploadChunk({ providerState: state, offset, bytes, total: current.size });
    if (pushed.providerState) {
      state = pushed.providerState;
      await saveDriveSession(current.id, state);
    }
    offset = pushed.nextOffset;
    await getPool().query("UPDATE upload_sessions SET provider_confirmed_bytes = $2 WHERE id = $1", [current.id, offset]);
    if (pushed.status === "complete" && pushed.object) {
      await recordChunk(current.id, current.size, pushed.object.ref.id, hash.digest());
      return pushed.object.ref.id;
    }
  }
  throw new Error("Storage did not finish the upload.");
}
