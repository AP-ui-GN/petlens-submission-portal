import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { getPool } from "@/server/db/pool";
import { isSubmissionPublicId, isUuid } from "@/lib/ids";
import { classifyDatasetFile, fileExtension, mimeTypeFor } from "@/lib/research-files";
import type { UploadLimits } from "@/lib/limits";
import type { FileOutcome } from "@/lib/upload-session";
import { readGoogleConfig, type GoogleConfig } from "@/server/google/config";
import { requestAccessToken } from "@/server/google/auth";
import { SubmissionNotSaved } from "@/server/google/errors";
import { downloadDriveFile, findSubmissionFolder, sessionDriveUploader } from "@/server/storage/adapters/google-drive";
import { authorizeMutableSubmission, prepareDriveTree } from "@/server/services/submissions";
import { receiveStagedFile } from "@/server/uploads/incoming";
import { getUpload, markArchiveExtractionFailed, recordChunk, releaseArchiveBytes, reserveUpload } from "@/server/uploads/sessions";
import { materializeStaged, pushStagedBytes, stageLocalFile } from "@/server/uploads/staging";
import { extractArchive, fileStartsWithZipMagic } from "@/server/uploads/extract-zip";
import { entryClientKeys } from "@/server/uploads/zip-identity";

export async function openSubmission(input: { config: GoogleConfig; submissionId: string; fetchImpl?: typeof fetch }) {
  const tree = await prepareDriveTree(input.config, input.submissionId, input.fetchImpl ?? fetch);
  return { submissionId: input.submissionId, folderId: tree.rootId };
}

export async function uploadOneFile(input: {
  config: GoogleConfig | null;
  request: Request;
  limits: UploadLimits;
  fetchImpl?: typeof fetch;
}): Promise<{ submissionId: string; ok: boolean; files: FileOutcome[] }> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const received = await receiveStagedFile(input.request, input.limits.maxFileBytes, async (fields, filename) => {
    const submissionId = fields.submissionId?.trim() ?? "";
    const access = await authorizeMutableSubmission(submissionId, fields.uploadToken ?? "");
    if (!isSubmissionPublicId(submissionId) || !access) throw new SubmissionNotSaved("The submission id is missing.");
    if (!isUuid(fields.clientFileKey ?? "")) throw new SubmissionNotSaved("Each file needs its own id. Nothing was saved.");
    const declared = Number(fields.size);
    const zip = filename.toLowerCase().endsWith(".zip");
    const classified = classifyDatasetFile(filename, declared);
    if (!zip && classified.kind === "rejected") throw new SubmissionNotSaved(classified.reason);
    const session = await reserveUpload({
      submissionId,
      clientFileKey: fields.clientFileKey,
      name: filename,
      relativePath: filename,
      category: zip ? "archive" : classified.kind,
      size: declared,
      mimeType: zip ? "application/zip" : mimeTypeFor(filename),
      maxSubmissionBytes: input.limits.maxFileBytes > declared ? input.limits.maxSubmissionBytes : input.limits.maxSubmissionBytes,
    });
    return session.id;
  });
  const submissionId = received.fields.submissionId?.trim() ?? "";
  const access = await authorizeMutableSubmission(submissionId, received.fields.uploadToken ?? "");
  if (!access) throw new SubmissionNotSaved("The submission id is missing. Nothing was saved.");
  if (!input.config) return storeLocally(received, input.limits);
  const token = await requestAccessToken(input.config, fetchImpl);
  const containers = await containerMap(access.id);
  const folderId = containers.root ?? (await findSubmissionFolder(token, submissionId, fetchImpl));
  if (!folderId) throw new SubmissionNotSaved("The submission folder is missing. Nothing was saved.");
  const finished = await getUpload(received.sessionId);
  if (finished?.driveFileId && finished.storageStatus === "uploaded" && fileExtension(received.filename) !== ".zip") {
    return { submissionId, ok: true, files: [{ name: received.filename, ok: true, fileId: finished.driveFileId, size: finished.size }] };
  }
  const directory = await mkdtemp(path.join(tmpdir(), "petlens-cache-"));
  try {
    const cached = path.join(directory, "staged.bin");
    const stagedBytes = await materializeStaged(received.sessionId, cached);
    if (stagedBytes === 0 && finished?.driveFileId && fileExtension(received.filename) === ".zip") {
      await downloadDriveFile(token, finished.driveFileId, cached, fetchImpl);
    }
    const name = received.filename;
    const size = Number(received.fields.size);
    if ((await fileStartsWithZipMagic(cached)) || fileExtension(name) === ".zip") {
      const files = await storeArchive(
        token,
        containers.dataset ?? folderId,
        containers.videos ?? folderId,
        containers.documents ?? folderId,
        cached,
        name,
        input.limits,
        0,
        fetchImpl,
        { submissionId, clientFileKey: received.fields.clientFileKey, entries: received.fields.entries },
      );
      return { submissionId, ok: files.length > 0 && files.every((file) => file.ok), files };
    }
    const classified = classifyDatasetFile(name, size);
    if (classified.kind === "rejected") return { submissionId, ok: false, files: [{ name, ok: false, message: classified.reason }] };
    const parent = classified.kind === "video" ? (containers.videos ?? folderId) : (containers.documents ?? folderId);
    const fileId = await storeNamedFile(token, parent, name, cached, mimeTypeFor(name), fetchImpl, {
      submissionId,
      clientFileKey: received.fields.clientFileKey,
      category: classified.kind,
      size,
      limits: input.limits,
    });
    return { submissionId, ok: true, files: [{ name, ok: true, fileId, kind: classified.kind, size }] };
  } catch (error) {
    return {
      submissionId,
      ok: false,
      files: [{ name: received.filename, ok: false, message: fileError(error, received.filename) }],
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function containerMap(submissionInternalId: number) {
  const result = await getPool().query<{ kind: string; provider_container_id: string | null }>(
    "SELECT kind, provider_container_id FROM storage_containers WHERE submission_id = $1",
    [submissionInternalId],
  );
  const map: { root?: string; videos?: string; documents?: string; dataset?: string } = {};
  for (const row of result.rows) {
    if (row.provider_container_id && (row.kind === "root" || row.kind === "videos" || row.kind === "documents" || row.kind === "dataset")) {
      map[row.kind] = row.provider_container_id;
    }
  }
  return map;
}

async function storeLocally(received: { sessionId: string; filename: string; fields: Record<string, string> }, limits: UploadLimits) {
  void limits;
  const submissionId = received.fields.submissionId?.trim() ?? "";
  const directory = await mkdtemp(path.join(tmpdir(), "petlens-local-"));
  try {
    const cached = path.join(directory, "staged.bin");
    await materializeStaged(received.sessionId, cached);
    const name = received.filename;
    const size = Number(received.fields.size);
    const digest = await hashFile(cached);
    await recordChunk(received.sessionId, size, `local-${received.sessionId}`, digest);
    if (!(await fileStartsWithZipMagic(cached)) && fileExtension(name) !== ".zip") {
      const classified = classifyDatasetFile(name, size);
      if (classified.kind === "rejected") {
        return { submissionId, ok: false, files: [{ name, ok: false, message: classified.reason }] };
      }
      return { submissionId, ok: true, files: [{ name, ok: true, fileId: `local-${received.sessionId}`, kind: classified.kind, size }] };
    }
    if (!(await fileStartsWithZipMagic(cached))) {
      await rejectStoredArchive(submissionId, received.fields.clientFileKey);
      return { submissionId, ok: false, files: [{ name, ok: false, message: "This file is not a valid ZIP archive." }] };
    }
    const queued = await queueArchiveExtraction(submissionId, received.fields.clientFileKey, received.fields.entries);
    return {
      submissionId,
      ok: true,
      files: [{ name, ok: true, fileId: `local-${received.sessionId}`, size, message: queued }],
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function storeNamedFile(
  token: string,
  folderId: string,
  name: string,
  diskPath: string,
  mime: string,
  fetchImpl: typeof fetch,
  context: { submissionId: string; clientFileKey?: string; category: string; size: number; limits: UploadLimits },
) {
  if (!context.clientFileKey || !isUuid(context.clientFileKey)) {
    throw new SubmissionNotSaved("Each file needs its own id. Nothing was saved.");
  }
  const session = await reserveUpload({
    submissionId: context.submissionId,
    clientFileKey: context.clientFileKey,
    name,
    relativePath: name,
    category: context.category,
    size: context.size,
    mimeType: mime,
    maxSubmissionBytes: context.limits.maxSubmissionBytes,
  });
  if (session.driveFileId) {
    const previous = await storedSha(session.storageObjectId);
    const digest = await hashFile(diskPath);
    if (previous && !previous.equals(digest)) {
      throw new SubmissionNotSaved("This file already has different bytes. Nothing was replaced.");
    }
    return session.driveFileId;
  }
  if (session.uploadedBytes < session.size) await stageLocalFile(session.id, diskPath);
  const pushed = await pushStagedBytes({
    sessionId: session.id,
    provider: sessionDriveUploader(token, fetchImpl),
    containerId: folderId,
  });
  return pushed.fileId;
}

async function storeArchive(
  token: string,
  datasetFolderId: string,
  videosFolderId: string,
  documentsFolderId: string,
  zipPath: string,
  archiveName: string,
  limits: UploadLimits,
  usedBytes: number,
  fetchImpl: typeof fetch,
  context: { submissionId: string; clientFileKey?: string; entries?: string },
): Promise<FileOutcome[]> {
  if (!(await fileStartsWithZipMagic(zipPath))) {
    await rejectStoredArchive(context.submissionId, context.clientFileKey);
    return [{ name: archiveName, ok: false, message: "This file is not a valid ZIP archive." }];
  }
  void videosFolderId;
  void documentsFolderId;
  void usedBytes;
  if (!context.clientFileKey || !isUuid(context.clientFileKey)) {
    return [{ name: archiveName, ok: false, message: "Each file needs its own id. Nothing was saved." }];
  }
  try {
    const zipSize = (await stat(zipPath)).size;
    const archiveFileId = await storeNamedFile(token, datasetFolderId, archiveName, zipPath, "application/zip", fetchImpl, {
      submissionId: context.submissionId,
      clientFileKey: context.clientFileKey,
      category: "archive",
      size: zipSize,
      limits,
    });
    const queued = await queueArchiveExtraction(context.submissionId, context.clientFileKey, context.entries);
    return [{ name: archiveName, ok: true, fileId: archiveFileId, size: zipSize, message: queued }];
  } catch (error) {
    return [{ name: archiveName, ok: false, message: fileError(error, archiveName) }];
  }
}

async function rejectStoredArchive(submissionId: string, clientFileKey: string | undefined) {
  if (!clientFileKey) return;
  await getPool().query(
    `UPDATE archives
     SET status = 'rejected', rejection_reason = 'This file is not a valid ZIP archive.', updated_at = now()
     FROM submissions s
     WHERE archives.submission_id = s.id AND s.public_id = $1 AND archives.client_file_key = $2 AND archives.status <> 'extracted'`,
    [submissionId, clientFileKey],
  );
  const open = await getPool().query<{ id: string; submission_id: string; planned_size: string }>(
    `SELECT u.id, u.submission_id::text, u.planned_size::text
     FROM upload_sessions u
     JOIN submissions s ON s.id = u.submission_id
     WHERE s.public_id = $1 AND u.client_file_key = $2 AND u.status IN ('reserved', 'uploading', 'finalizing')`,
    [submissionId, clientFileKey],
  );
  const session = open.rows[0];
  if (!session) return;
  await getPool().query(
    "UPDATE upload_sessions SET status = 'failed', last_error = 'This file is not a valid ZIP archive.', updated_at = now() WHERE id = $1",
    [session.id],
  );
  await getPool().query(
    "UPDATE submissions SET reserved_bytes = GREATEST(reserved_bytes - $2, 0) WHERE id = $1",
    [session.submission_id, Number(session.planned_size)],
  );
}

async function queueArchiveExtraction(submissionId: string, clientFileKey: string | undefined, entries: string | undefined) {
  if (!clientFileKey || !isUuid(clientFileKey)) throw new SubmissionNotSaved("Each file needs its own id. Nothing was saved.");
  const archive = await getPool().query<{ id: string; status: string }>(
    `SELECT archives.id::text, archives.status
     FROM archives
     JOIN submissions s ON s.id = archives.submission_id
     WHERE s.public_id = $1 AND archives.client_file_key = $2`,
    [submissionId, clientFileKey],
  );
  const row = archive.rows[0];
  if (!row) throw new SubmissionNotSaved("The archive was not stored. Nothing was extracted.");
  await getPool().query(
    `UPDATE archives SET plan = $2::jsonb, status = CASE WHEN status = 'extracted' THEN status ELSE 'uploaded' END, updated_at = now() WHERE id = $1`,
    [row.id, JSON.stringify({ entries: parseSupplied(entries) })],
  );
  if (row.status !== "extracted") {
    const existing = await getPool().query(
      `SELECT id FROM jobs WHERE kind = 'archive.extract' AND status IN ('queued', 'running') AND payload->>'archiveId' = $1 LIMIT 1`,
      [row.id],
    );
    if (!existing.rowCount) {
      await getPool().query(`INSERT INTO jobs (kind, payload) VALUES ('archive.extract', $1::jsonb)`, [JSON.stringify({ archiveId: Number(row.id) })]);
    }
  }
  return "Archive stored. Extraction is queued.";
}

export async function extractStoredArchive(
  archiveId: number,
  fetchImpl: typeof fetch = fetch,
  config: GoogleConfig | null = readGoogleConfig(),
) {
  const archive = await getPool().query<{
    id: string;
    status: string;
    client_file_key: string;
    submission_id: string;
    public_id: string;
    plan: { entries?: { name?: string; clientFileKey?: string }[] } | null;
    provider_object_id: string | null;
    session_id: string;
  }>(
    `SELECT archives.id::text, archives.status, archives.client_file_key, archives.submission_id::text, s.public_id,
            archives.plan, so.provider_object_id, sessions.id AS session_id
     FROM archives
     JOIN submissions s ON s.id = archives.submission_id
     JOIN storage_objects so ON so.id = archives.storage_object_id
     JOIN upload_sessions sessions ON sessions.storage_object_id = archives.storage_object_id
     WHERE archives.id = $1`,
    [archiveId],
  );
  const row = archive.rows[0];
  if (!row) throw new Error("The archive does not exist.");
  if (row.status === "extracted") return;
  await getPool().query("UPDATE archives SET status = 'inspecting', updated_at = now() WHERE id = $1 AND status <> 'extracted'", [archiveId]);
  const limits = (await import("@/lib/limits")).readUploadLimits();
  const directory = await mkdtemp(path.join(tmpdir(), "petlens-extract-"));
  try {
    const zipPath = path.join(directory, "archive.zip");
    const staged = await materializeStaged(row.session_id, zipPath);
    if (staged === 0) {
      if (!row.provider_object_id || row.provider_object_id.startsWith("local-")) {
        throw new Error("The stored archive bytes are missing.");
      }
      if (!config) throw new Error("Google Drive is not connected.");
      const token = await requestAccessToken(config, fetchImpl);
      await downloadDriveFile(token, row.provider_object_id, zipPath, fetchImpl);
    }
    const extracted = await extractArchive(zipPath, directory, limits, 0, { entries: 0, bytes: 0 }, limits.maxArchiveExpandedBytes, "archive.zip");
    const fatal = extracted.length === 1 && extracted[0]?.message && !extracted[0].path;
    if (fatal && extracted[0]?.message) throw new Error(extracted[0].message);
    const keys = entryClientKeys(row.client_file_key, extracted.map((entry) => entry.name), row.plan?.entries ?? []);
    const containers = await containerMap(Number(row.submission_id));
    const token = config ? await requestAccessToken(config, fetchImpl) : null;
    const rootFolder = token ? (containers.root ?? (await findSubmissionFolder(token, row.public_id, fetchImpl))) : null;
    let failed = extracted.length === 0;
    for (const [index, entry] of extracted.entries()) {
      const assigned = keys[index];
      if (!entry.path || entry.message || !assigned || assigned.clientFileKey === row.client_file_key) {
        failed = true;
        continue;
      }
      const bytes = (await stat(entry.path)).size;
      const kind = entry.kind === "document" ? "document" : "video";
      if (!token) {
        const session = await reserveUpload({
          submissionId: row.public_id,
          clientFileKey: assigned.clientFileKey,
          name: entry.name,
          relativePath: entry.name,
          category: kind,
          size: bytes,
          mimeType: mimeTypeFor(entry.name),
          maxSubmissionBytes: limits.maxSubmissionBytes,
        });
        if (!session.driveFileId) await recordChunk(session.id, bytes, `local-${session.id}`, await hashFile(entry.path));
      } else {
        const folder = (kind === "document" ? containers.documents : containers.videos) ?? rootFolder;
        if (!folder) throw new Error("The submission folder is missing.");
        await storeNamedFile(token, folder, entry.name, entry.path, mimeTypeFor(entry.name), fetchImpl, {
          submissionId: row.public_id,
          clientFileKey: assigned.clientFileKey,
          category: kind,
          size: bytes,
          limits,
        });
      }
      await rememberArchiveEntry(row.public_id, row.client_file_key, assigned.clientFileKey, entry.name, kind);
      const storedEntry = await getPool().query(
        `SELECT 1
         FROM ${kind === "document" ? "documents" : "videos"} files
         JOIN storage_objects so ON so.id = files.storage_object_id
         JOIN submissions s ON s.id = files.submission_id
         WHERE s.public_id = $1 AND files.client_file_key = $2 AND so.status IN ('stored', 'verified')`,
        [row.public_id, assigned.clientFileKey],
      );
      if (!storedEntry.rowCount) failed = true;
    }
    if (failed) {
      await markArchiveExtractionFailed(row.public_id, row.client_file_key);
      throw new Error("The archive was not fully extracted.");
    }
    await releaseArchiveBytes(row.public_id, row.client_file_key);
  } catch (error) {
    await markArchiveExtractionFailed(row.public_id, row.client_file_key);
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function rememberArchiveEntry(submissionPublicId: string, archiveKey: string, entryKey: string, entryName: string, kind: "video" | "document") {
  const table = kind === "document" ? "documents" : "videos";
  await getPool().query(
    `UPDATE ${table} AS files
     SET source_archive_id = archives.id, archive_entry_path = $4, updated_at = now()
     FROM archives
     JOIN submissions s ON s.id = archives.submission_id
     JOIN upload_sessions sessions ON sessions.storage_object_id = archives.storage_object_id
     WHERE s.public_id = $1
       AND sessions.client_file_key = $2
       AND files.client_file_key = $3
       AND files.submission_id = s.id`,
    [submissionPublicId, archiveKey, entryKey, entryName],
  );
}

function parseSupplied(raw: string | undefined) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { name?: string; clientFileKey?: string }[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function storedSha(storageObjectId: number | null) {
  if (!storageObjectId) return null;
  const row = await getPool().query<{ sha256: Buffer | null }>("SELECT sha256 FROM storage_objects WHERE id = $1", [storageObjectId]);
  return row.rows[0]?.sha256 ?? null;
}

async function hashFile(filePath: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest();
}

function fileError(error: unknown, name: string) {
  if (typeof error === "object" && error && "code" in error && typeof error.code === "string" && /^[0-9A-Z]{5}$/.test(error.code)) {
    return `Drive did not store ${name}.`;
  }
  if (error instanceof Error && error.message) return error.message;
  return `Drive did not store ${name}.`;
}
