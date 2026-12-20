import { randomBytes } from "node:crypto";
import { PROTECTED_TABS, SHEET_COLUMNS, SUBMISSION_TAB, type GoogleConfig } from "@/server/google/config";
import { requestAccessToken } from "@/server/google/auth";
import { SubmissionNotSaved } from "@/server/google/errors";
import { googleJson } from "@/server/google/http";
import { createSubmissionFolder, storeDriveFile } from "@/server/storage/adapters/google-drive";

export { SubmissionNotSaved } from "@/server/google/errors";
export { requestAccessToken } from "@/server/google/auth";
export {
  DATASET_FOLDER_NAME,
  INCOMING_VIDEOS_FOLDER_NAME,
  createDriveFolder,
  createSubmissionFolder,
  deleteDriveFile,
  ensureSubmissionTree,
  findSubmissionFolder,
  listStoredFiles,
  storeDriveFile,
  submissionByteTotal,
} from "@/server/storage/adapters/google-drive";
export { findIncomingVideosFolder } from "@/server/storage/drive-folders";

export type ResearchRecord = {
  fullName: string;
  email: string;
  organizationName: string;
  fieldOfResearch: string;
  researchDetails: string;
  notes: string;
};

export type DiskUpload = {
  name: string;
  type: string;
  path: string;
};

export function createSubmissionId() {
  return `SUB-${randomBytes(6).toString("hex").toUpperCase()}`;
}

export function submissionRow(input: {
  submissionId: string;
  record: ResearchRecord;
  videoCount: number;
  documentCount: number;
  folderId: string;
  fileIds: string[];
  date: string;
  status?: "Received" | "Partial";
}) {
  const references = [`folder:${input.folderId}`, ...input.fileIds.map((id) => `file:${id}`)].join(" ");
  return [
    input.submissionId,
    input.record.fullName,
    input.record.email,
    input.record.organizationName,
    input.record.fieldOfResearch,
    input.record.researchDetails,
    input.date,
    String(input.videoCount),
    String(input.documentCount),
    references,
    input.status ?? "Received",
    input.record.notes,
  ];
}

export async function submitResearchData(input: {
  config: GoogleConfig;
  record: ResearchRecord;
  videos: DiskUpload[];
  documents: DiskUpload[];
  fetchImpl?: typeof fetch;
  now?: Date;
  submissionId?: string;
  status?: "Received" | "Partial";
}): Promise<{ submissionId: string; folderId: string; fileIds: string[] }> {
  if ((PROTECTED_TABS as readonly string[]).includes(SUBMISSION_TAB)) {
    throw new SubmissionNotSaved("The submission tab would overwrite an existing form tab.");
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const token = await requestAccessToken(input.config, fetchImpl);
  const submissionId = input.submissionId ?? createSubmissionId();
  const folderId = await createSubmissionFolder(token, submissionId, fetchImpl);
  const fileIds: string[] = [];
  for (const file of [...input.videos, ...input.documents]) {
    fileIds.push(await storeDriveFile(token, folderId, file.name, file.path, file.type, fetchImpl));
  }
  await upsertSubmissionRow(
    token,
    input.config.sheetId,
    submissionRow({
      submissionId,
      record: input.record,
      videoCount: input.videos.length,
      documentCount: input.documents.length,
      folderId,
      fileIds,
      date: (input.now ?? new Date()).toISOString(),
      status: input.status,
    }),
    fetchImpl,
  );
  return { submissionId, folderId, fileIds };
}

export async function upsertSubmissionRow(token: string, sheetId: string, row: string[], fetchImpl: typeof fetch) {
  assertManagedTab(SUBMISSION_TAB);
  const spreadsheet = await googleJson<{ sheets?: { properties?: { title?: string } }[] }>(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties.title`,
    token,
  );
  const titles = (spreadsheet.sheets ?? []).map((sheet) => sheet.properties?.title ?? "");
  if (!titles.includes(SUBMISSION_TAB)) {
    await googleJson(fetchImpl, `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}:batchUpdate`, token, {
      requests: [{ addSheet: { properties: { title: SUBMISSION_TAB } } }],
    });
  }
  const headerRead = await googleJson<{ values?: string[][] }>(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${SUBMISSION_TAB}!A1:L1`)}`,
    token,
  );
  if ((headerRead.values?.[0] ?? []).length === 0) await appendValues(fetchImpl, token, sheetId, [...SHEET_COLUMNS]);
  const idColumn = await googleJson<{ values?: string[][] }>(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${SUBMISSION_TAB}!A:A`)}`,
    token,
  );
  const existingRow = (idColumn.values ?? []).findIndex((value) => value[0] === row[0]);
  if (existingRow >= 0) {
    const line = existingRow + 1;
    await googleJson(
      fetchImpl,
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${SUBMISSION_TAB}!A${line}:L${line}`)}?valueInputOption=RAW`,
      token,
      { values: [row] },
      "PUT",
    );
    return;
  }
  try {
    await appendValues(fetchImpl, token, sheetId, row);
  } catch (error) {
    const again = await googleJson<{ values?: string[][] }>(
      fetchImpl,
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${SUBMISSION_TAB}!A:A`)}`,
      token,
    );
    if ((again.values ?? []).some((value) => value[0] === row[0])) return;
    throw error;
  }
}

export function assertManagedTab(title: string) {
  if ((PROTECTED_TABS as readonly string[]).includes(title)) {
    throw new SubmissionNotSaved(`The sheet tab ${title} is not written by this portal.`);
  }
}

async function appendValues(fetchImpl: typeof fetch, token: string, sheetId: string, row: string[]) {
  const range = encodeURIComponent(`${SUBMISSION_TAB}!A:L`);
  await googleJson(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    token,
    { values: [row] },
    undefined,
    0,
    false,
  );
}
