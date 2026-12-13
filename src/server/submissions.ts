import { stat } from "node:fs/promises";
import path from "node:path";
import { getPool } from "@/server/db/pool";
import { isSubmissionPublicId, isUuid } from "@/lib/ids";
import { classifyDatasetFile, fileExtension, mimeTypeFor } from "@/lib/research-files";
import type { UploadLimits } from "@/lib/limits";
import type { FileOutcome } from "@/lib/upload-session";
import type { GoogleConfig } from "@/server/google/config";
import { requestAccessToken } from "@/server/google/auth";
import { SubmissionNotSaved } from "@/server/google/errors";
import { findSubmissionFolder, storeDriveFile } from "@/server/storage/adapters/google-drive";
import { authorizeSubmission, prepareDriveTree } from "@/server/services/submissions";
import { recordChunk, reserveUpload } from "@/server/uploads/sessions";
import { extractArchive, fileStartsWithZipMagic } from "@/server/uploads/extract-zip";
import { receiveSingleFile } from "@/server/uploads/incoming";
import { withTempDir } from "@/server/uploads/temp";

export async function openSubmission(input: { config: GoogleConfig; submissionId: string; fetchImpl?: typeof fetch }) {
  const tree = await prepareDriveTree(input.config, input.submissionId, input.fetchImpl ?? fetch);
  return { submissionId: input.submissionId, folderId: tree.rootId };
}

export async function uploadOneFile(input: {
  config: GoogleConfig;
  request: Request;
  limits: UploadLimits;
  fetchImpl?: typeof fetch;
}): Promise<{ submissionId: string; files: FileOutcome[] }> {
  const fetchImpl = input.fetchImpl ?? fetch;
  return withTempDir(async (directory) => {
    const received = await receiveSingleFile(input.request, directory, input.limits.maxFileBytes, input.limits.uploadBatchSize);
    const submissionId = received.fields.submissionId?.trim() ?? "";
    if (!received.file) return { submissionId, files: [{ name: "file", ok: false, message: "The upload did not include a file." }] };
    const uploaded = received.file;
    const access = await authorizeSubmission(submissionId, received.fields.uploadToken ?? "");
    if (!isSubmissionPublicId(submissionId) || !access) {
      return { submissionId, files: [{ name: uploaded.name, ok: false, message: "The submission id is missing." }] };
    }
    if (uploaded.truncated) {
      return { submissionId, files: [{ name: uploaded.name, ok: false, message: "This file is larger than the upload limit." }] };
    }
    const size = (await stat(uploaded.path)).size;
    if (size > input.limits.maxFileBytes) {
      return { submissionId, files: [{ name: uploaded.name, ok: false, message: "This file is larger than the upload limit." }] };
    }
    const token = await requestAccessToken(input.config, fetchImpl);
    const usage = await getPool().query<{ stored_bytes: string; reserved_bytes: string }>(
      "SELECT stored_bytes, reserved_bytes FROM submissions WHERE id = $1",
      [access.id],
    );
    const used = Number(usage.rows[0]?.stored_bytes ?? 0) + Number(usage.rows[0]?.reserved_bytes ?? 0);
    const containers = await containerMap(access.id);
    const folderId = containers.root ?? (await findSubmissionFolder(token, submissionId, fetchImpl));
    if (!folderId) throw new SubmissionNotSaved("The submission folder is missing. Nothing was saved.");
    if (used + size > input.limits.maxSubmissionBytes) {
      return { submissionId, files: [{ name: uploaded.name, ok: false, message: "This file would make the submission larger than the upload limit." }] };
    }
    if ((await fileStartsWithZipMagic(uploaded.path)) || fileExtension(uploaded.name) === ".zip") {
      return {
        submissionId,
        files: await storeArchive(token, containers.dataset ?? folderId, containers.videos ?? folderId, containers.documents ?? folderId, uploaded.path, uploaded.name, input.limits, used, fetchImpl, {
          submissionId,
          clientFileKey: received.fields.clientFileKey,
          entries: received.fields.entries,
        }),
      };
    }
    const classified = classifyDatasetFile(uploaded.name, size);
    if (classified.kind === "rejected") {
      return { submissionId, files: [{ name: uploaded.name, ok: false, message: classified.reason }] };
    }
    try {
      const parent = classified.kind === "video" ? (containers.videos ?? folderId) : (containers.documents ?? folderId);
      const fileId = await storeNamedFile(token, parent, uploaded.name, uploaded.path, mimeTypeFor(uploaded.name), fetchImpl, {
        submissionId,
        clientFileKey: received.fields.clientFileKey,
        category: classified.kind,
        size,
        limits: input.limits,
      });
      return { submissionId, files: [{ name: uploaded.name, ok: true, fileId, kind: classified.kind, size }] };
    } catch (error) {
      return { submissionId, files: [{ name: uploaded.name, ok: false, message: fileError(error, uploaded.name) }] };
    }
  });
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

async function storeNamedFile(
  token: string,
  folderId: string,
  name: string,
  diskPath: string,
  mime: string,
  fetchImpl: typeof fetch,
  context: { submissionId: string; clientFileKey?: string; category: string; size: number; limits: UploadLimits },
) {
  if (context.clientFileKey && isUuid(context.clientFileKey)) {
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
    if (session.driveFileId) return session.driveFileId;
    const fileId = await storeDriveFile(token, folderId, name, diskPath, mime, fetchImpl, session.storedName ?? undefined);
    await recordChunk(session.id, context.size, fileId);
    return fileId;
  }
  return storeDriveFile(token, folderId, name, diskPath, mime, fetchImpl);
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
  if (extracted.length === 1 && extracted[0]?.message && !extracted[0].path) {
    const only = extracted[0];
    if (
      only.message === "The archive has too many files." ||
      only.message === "The archive expands beyond the submission limit." ||
      only.message === "This file would make the submission larger than the upload limit." ||
      only.message === "The archive is damaged."
    ) {
      return [{ name: archiveName, ok: false, message: only.message }];
    }
  }
  const entryKeys = parseEntryKeys(context.entries);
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
  for (const entry of extracted) {
    if (!entry.path || entry.message) {
      outcomes.push({ name: entry.name, ok: false, message: entry.message ?? "The file was not uploaded." });
      continue;
    }
    try {
      const bytes = (await stat(entry.path)).size;
      if (usedBytes + acceptedBytes + bytes > limits.maxSubmissionBytes) {
        outcomes.push({ name: entry.name, ok: false, message: "This file would make the submission larger than the upload limit." });
        continue;
      }
      const fileId = await storeNamedFile(token, entry.kind === "video" ? videosFolderId : documentsFolderId, entry.name, entry.path, mimeTypeFor(entry.name), fetchImpl, {
        submissionId: context.submissionId,
        clientFileKey: entryKeys.get(entry.name) ?? undefined,
        category: entry.kind === "document" ? "document" : "video",
        size: bytes,
        limits,
      });
      acceptedBytes += bytes;
      outcomes.push({ name: entry.name, ok: true, fileId, kind: entry.kind, size: bytes });
    } catch (error) {
      outcomes.push({ name: entry.name, ok: false, message: fileError(error, entry.name) });
    }
  }
  return outcomes;
}

function parseEntryKeys(raw: string | undefined) {
  const keys = new Map<string, string>();
  if (!raw) return keys;
  try {
    const parsed = JSON.parse(raw) as { name?: string; clientFileKey?: string }[];
    if (!Array.isArray(parsed)) return keys;
    for (const entry of parsed) {
      if (entry.name && entry.clientFileKey && isUuid(entry.clientFileKey)) keys.set(entry.name, entry.clientFileKey);
    }
  } catch {
    return keys;
  }
  return keys;
}

function fileError(error: unknown, name: string) {
  if (error instanceof SubmissionNotSaved) return error.message;
  return `Drive did not store ${name}.`;
}
