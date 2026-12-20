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
import type { GoogleConfig } from "@/server/google/config";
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
    const extracted = await extractArchive(cached, directory, limits, 0, { entries: 0, bytes: 0 }, limits.maxArchiveExpandedBytes, name);
    const supplied = parseSupplied(received.fields.entries);
    const keys = entryClientKeys(received.fields.clientFileKey || name, extracted.map((entry) => entry.name), supplied);
    const files: FileOutcome[] = [{ name, ok: true, fileId: `local-${received.sessionId}`, size }];
    for (const [index, entry] of extracted.entries()) {
      const assigned = keys[index];
      if (!entry.path || entry.message || !assigned) {
        files.push({ name: entry.name, ok: false, message: entry.message ?? "The file was not uploaded." });
        continue;
      }
      const bytes = (await stat(entry.path)).size;
      const session = await reserveUpload({
        submissionId,
        clientFileKey: assigned.clientFileKey,
        name: entry.name,
        relativePath: entry.name,
        category: entry.kind === "document" ? "document" : "video",
        size: bytes,
        mimeType: mimeTypeFor(entry.name),
        maxSubmissionBytes: limits.maxSubmissionBytes,
      });
      if (!session.driveFileId) {
        await recordChunk(session.id, bytes, `local-${session.id}`, await hashFile(entry.path));
      }
      files.push({ name: entry.name, ok: true, fileId: session.driveFileId ?? `local-${session.id}`, kind: entry.kind, size: bytes });
      if (received.fields.clientFileKey && isUuid(received.fields.clientFileKey)) {
        await rememberArchiveEntry(submissionId, received.fields.clientFileKey, assigned.clientFileKey, entry.name, entry.kind === "document" ? "document" : "video");
      }
    }
    const entries = files.filter((file) => file.name !== name);
    if (received.fields.clientFileKey && isUuid(received.fields.clientFileKey)) {
      if (entries.length > 0 && entries.every((file) => file.ok)) await releaseArchiveBytes(submissionId, received.fields.clientFileKey);
      else await markArchiveExtractionFailed(submissionId, received.fields.clientFileKey);
    }
    return { submissionId, ok: files.every((file) => file.ok), files };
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
    return [{ name: archiveName, ok: false, message: "This file is not a valid ZIP archive." }];
  }
  const remaining = limits.maxSubmissionBytes - usedBytes;
  if (remaining <= 0) {
    return [{ name: archiveName, ok: false, message: "This file would make the submission larger than the upload limit." }];
  }
  const extracted = await extractArchive(
    zipPath,
    path.dirname(zipPath),
    limits,
    0,
    { entries: 0, bytes: 0 },
    Math.min(limits.maxArchiveExpandedBytes, remaining),
  );
  const fatal =
    extracted.length === 1 &&
    extracted[0]?.message &&
    !extracted[0].path &&
    (extracted[0].message === "The archive has too many files." ||
      extracted[0].message === "The archive expands beyond the submission limit." ||
      extracted[0].message === "This file would make the submission larger than the upload limit." ||
      extracted[0].message === "The archive is damaged.");
  if (fatal && extracted[0]) return [{ name: archiveName, ok: false, message: extracted[0].message }];
  const supplied = parseSupplied(context.entries);
  const keys = entryClientKeys(context.clientFileKey || archiveName, extracted.map((entry) => entry.name), supplied);
  const outcomes: FileOutcome[] = [];
  if (context.clientFileKey && isUuid(context.clientFileKey)) {
    try {
      const zipSize = (await stat(zipPath)).size;
      const archiveId = await storeNamedFile(token, datasetFolderId, archiveName, zipPath, "application/zip", fetchImpl, {
        submissionId: context.submissionId,
        clientFileKey: context.clientFileKey,
        category: "archive",
        size: zipSize,
        limits,
      });
      outcomes.push({ name: archiveName, ok: true, fileId: archiveId, size: zipSize });
    } catch (error) {
      outcomes.push({ name: archiveName, ok: false, message: fileError(error, archiveName) });
    }
  }
  let acceptedBytes = 0;
  for (const [index, entry] of extracted.entries()) {
    const assigned = keys[index];
    if (!entry.path || entry.message || !assigned) {
      outcomes.push({ name: entry.name, ok: false, message: entry.message ?? "The file was not uploaded." });
      continue;
    }
    try {
      const bytes = (await stat(entry.path)).size;
      if (usedBytes + acceptedBytes + bytes > limits.maxSubmissionBytes) {
        outcomes.push({ name: entry.name, ok: false, message: "This file would make the submission larger than the upload limit." });
        continue;
      }
      const fileId = await storeNamedFile(
        token,
        entry.kind === "document" ? documentsFolderId : videosFolderId,
        entry.name,
        entry.path,
        mimeTypeFor(entry.name),
        fetchImpl,
        {
          submissionId: context.submissionId,
          clientFileKey: assigned.clientFileKey,
          category: entry.kind === "document" ? "document" : "video",
          size: bytes,
          limits,
        },
      );
      acceptedBytes += bytes;
      outcomes.push({ name: entry.name, ok: true, fileId, kind: entry.kind, size: bytes });
      if (context.clientFileKey && isUuid(context.clientFileKey)) {
        await rememberArchiveEntry(context.submissionId, context.clientFileKey, assigned.clientFileKey, entry.name, entry.kind === "document" ? "document" : "video");
      }
    } catch (error) {
      outcomes.push({ name: entry.name, ok: false, message: fileError(error, entry.name) });
    }
  }
  if (context.clientFileKey && isUuid(context.clientFileKey)) {
    const archiveStored = outcomes.some((item) => item.name === archiveName && item.ok);
    const entries = outcomes.filter((item) => item.name !== archiveName);
    const complete = archiveStored && entries.length > 0 && entries.every((item) => item.ok);
    if (complete) await releaseArchiveBytes(context.submissionId, context.clientFileKey);
    else if (archiveStored) await markArchiveExtractionFailed(context.submissionId, context.clientFileKey);
  }
  return outcomes;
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
