import { randomBytes } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import { getDatabase } from "@/server/db";
import { classifyDatasetFile, fileExtension, mimeTypeFor } from "@/lib/research-files";
import type { UploadLimits } from "@/lib/limits";
import type { FileOutcome } from "@/lib/upload-session";
import type { GoogleConfig } from "@/server/google/config";
import type { ResearchRecord } from "@/server/google/submit";
import {
  createSubmissionFolder,
  createSubmissionId,
  deleteDriveFile,
  findSubmissionFolder,
  listStoredFiles,
  requestAccessToken,
  storeDriveFile,
  submissionByteTotal,
  submissionRow,
  SubmissionNotSaved,
  upsertSubmissionRow,
} from "@/server/google/submit";
import { extractArchive, fileStartsWithZipMagic } from "@/server/uploads/extract-zip";
import { receiveSingleFile } from "@/server/uploads/incoming";
import { withTempDir } from "@/server/uploads/temp";

export async function openSubmission(input: { config: GoogleConfig; fetchImpl?: typeof fetch }) {
  const fetchImpl = input.fetchImpl ?? fetch;
  const token = await requestAccessToken(input.config, fetchImpl);
  const submissionId = createSubmissionId();
  const folderId = await createSubmissionFolder(token, submissionId, fetchImpl);
  return { submissionId, folderId };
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
    if (!/^SUB-[A-F0-9]{12}$/.test(submissionId)) {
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
    const folderId = await findSubmissionFolder(token, submissionId, fetchImpl);
    if (!folderId) throw new SubmissionNotSaved("The submission folder is missing. Nothing was saved.");
    const used = await submissionByteTotal(token, folderId, fetchImpl);
    if (used + size > input.limits.maxSubmissionBytes) {
      return { submissionId, files: [{ name: uploaded.name, ok: false, message: "This file would make the submission larger than the upload limit." }] };
    }
    if ((await fileStartsWithZipMagic(uploaded.path)) || fileExtension(uploaded.name) === ".zip") {
      return { submissionId, files: await storeArchive(token, folderId, uploaded.path, uploaded.name, input.limits, used, fetchImpl) };
    }
    const classified = classifyDatasetFile(uploaded.name, size);
    if (classified.kind === "rejected") {
      return { submissionId, files: [{ name: uploaded.name, ok: false, message: classified.reason }] };
    }
    try {
      const fileId = await storeDriveFile(token, folderId, uploaded.name, uploaded.path, mimeTypeFor(uploaded.name), fetchImpl);
      return { submissionId, files: [{ name: uploaded.name, ok: true, fileId, kind: classified.kind, size }] };
    } catch (error) {
      return { submissionId, files: [{ name: uploaded.name, ok: false, message: fileError(error, uploaded.name) }] };
    }
  });
}

async function storeArchive(
  token: string,
  folderId: string,
  zipPath: string,
  archiveName: string,
  limits: UploadLimits,
  usedBytes: number,
  fetchImpl: typeof fetch,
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
  const outcomes: FileOutcome[] = [];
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
      const fileId = await storeDriveFile(token, folderId, entry.name, entry.path, mimeTypeFor(entry.name), fetchImpl);
      acceptedBytes += bytes;
      outcomes.push({ name: entry.name, ok: true, fileId, kind: entry.kind, size: bytes });
    } catch (error) {
      outcomes.push({ name: entry.name, ok: false, message: fileError(error, entry.name) });
    }
  }
  return outcomes;
}

export async function finalizeSubmission(input: {
  config: GoogleConfig;
  record: ResearchRecord;
  submissionId: string;
  failedCount: number;
  fetchImpl?: typeof fetch;
  now?: Date;
}) {
  const fetchImpl = input.fetchImpl ?? fetch;
  const token = await requestAccessToken(input.config, fetchImpl);
  const folderId = await findSubmissionFolder(token, input.submissionId, fetchImpl);
  if (!folderId) throw new SubmissionNotSaved("The submission folder is missing. Nothing was saved.");
  const stored = await listStoredFiles(token, folderId, fetchImpl);
  if (stored.length === 0) {
    await deleteDriveFile(token, folderId, fetchImpl);
    throw new SubmissionNotSaved("Nothing was saved.");
  }
  let videoCount = 0;
  let documentCount = 0;
  for (const file of stored) {
    const classified = classifyDatasetFile(file.name, Number(file.size ?? 0));
    if (classified.kind === "video") videoCount += 1;
    if (classified.kind === "document") documentCount += 1;
  }
  let syncPending = false;
  try {
    await upsertSubmissionRow(
      token,
      input.config.sheetId,
      submissionRow({
        submissionId: input.submissionId,
        record: input.record,
        videoCount,
        documentCount,
        folderId,
        fileIds: stored.map((file) => file.id),
        date: (input.now ?? new Date()).toISOString(),
        status: input.failedCount > 0 ? "Partial" : "Received",
      }),
      fetchImpl,
    );
  } catch (error) {
    syncPending = true;
    recordSyncFailure(input.submissionId, error);
  }
  return { submissionId: input.submissionId, partial: input.failedCount > 0, syncPending };
}

function recordSyncFailure(submissionId: string, error: unknown) {
  const db = getDatabase();
  db.prepare(
    `INSERT INTO sync_jobs (id, submission_id, operation, retry_count, status, last_error, last_attempt)
     VALUES (?, ?, 'submissions-row', 0, 'pending', ?, ?)`,
  ).run(`job-${randomBytes(6).toString("hex")}`, submissionId, error instanceof Error ? error.message : "Sheets sync failed", new Date().toISOString());
}

function fileError(error: unknown, name: string) {
  if (error instanceof SubmissionNotSaved) return error.message;
  return `Drive did not store ${name}.`;
}
