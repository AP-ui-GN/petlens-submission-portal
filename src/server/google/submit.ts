import { randomBytes } from "node:crypto";
import {
  PROTECTED_TABS,
  SHEET_COLUMNS,
  SUBMISSION_TAB,
  type GoogleConfig,
} from "@/server/google/config";

export type ResearchRecord = {
  fullName: string;
  email: string;
  organizationName: string;
  fieldOfResearch: string;
  researchDetails: string;
  notes: string;
};

export type UploadFile = {
  name: string;
  type: string;
  bytes: Uint8Array;
};

export class SubmissionNotSaved extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SubmissionNotSaved";
  }
}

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
    "Received",
    input.record.notes,
  ];
}

export async function submitResearchData(input: {
  config: GoogleConfig;
  record: ResearchRecord;
  videos: UploadFile[];
  documents: UploadFile[];
  fetchImpl?: typeof fetch;
  now?: Date;
  submissionId?: string;
}): Promise<{ submissionId: string; folderId: string; fileIds: string[] }> {
  if ((PROTECTED_TABS as readonly string[]).includes(SUBMISSION_TAB)) {
    throw new SubmissionNotSaved("The submission tab would overwrite an existing form tab.");
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const token = await requestAccessToken(input.config, fetchImpl);
  const submissionId = input.submissionId ?? createSubmissionId();
  const folderId = await createDriveFolder(token, submissionId, fetchImpl);
  const fileIds: string[] = [];
  for (const file of [...input.videos, ...input.documents]) {
    fileIds.push(await uploadDriveFile(token, folderId, file, fetchImpl));
  }
  await appendSubmissionRow(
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
    }),
    fetchImpl,
  );
  return { submissionId, folderId, fileIds };
}

async function requestAccessToken(config: GoogleConfig, fetchImpl: typeof fetch) {
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: config.refreshToken,
    grant_type: "refresh_token",
  });
  const response = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const payload = (await response.json().catch(() => null)) as { access_token?: string } | null;
  if (!response.ok || !payload?.access_token) {
    throw new SubmissionNotSaved("Google did not grant access. Nothing was saved.");
  }
  return payload.access_token;
}

async function createDriveFolder(token: string, submissionId: string, fetchImpl: typeof fetch) {
  const response = await fetchImpl("https://www.googleapis.com/drive/v3/files", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ name: submissionId, mimeType: "application/vnd.google-apps.folder" }),
  });
  const payload = (await response.json().catch(() => null)) as { id?: string } | null;
  if (!response.ok || !payload?.id) {
    throw new SubmissionNotSaved("Drive did not create a folder. Nothing was saved.");
  }
  return payload.id;
}

async function uploadDriveFile(token: string, folderId: string, file: UploadFile, fetchImpl: typeof fetch) {
  const boundary = `petlens-${randomBytes(8).toString("hex")}`;
  const metadata = JSON.stringify({ name: file.name, parents: [folderId] });
  const preamble = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${file.type || "application/octet-stream"}\r\n\r\n`;
  const ending = `\r\n--${boundary}--`;
  const body = Buffer.concat([Buffer.from(preamble), Buffer.from(file.bytes), Buffer.from(ending)]);
  const response = await fetchImpl("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": `multipart/related; boundary=${boundary}` },
    body,
  });
  const payload = (await response.json().catch(() => null)) as { id?: string } | null;
  if (!response.ok || !payload?.id) {
    throw new SubmissionNotSaved(`Drive did not store ${file.name}. The submission was not recorded.`);
  }
  return payload.id;
}

async function appendSubmissionRow(token: string, sheetId: string, row: string[], fetchImpl: typeof fetch) {
  const spreadsheet = await googleJson<{ sheets?: { properties?: { title?: string } }[] }>(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties.title`,
    token,
  );
  const titles = (spreadsheet.sheets ?? []).map((sheet) => sheet.properties?.title ?? "");
  if (!titles.includes(SUBMISSION_TAB)) {
    await googleJson(
      fetchImpl,
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}:batchUpdate`,
      token,
      { requests: [{ addSheet: { properties: { title: SUBMISSION_TAB } } }] },
    );
  }
  const existing = await googleJson<{ values?: string[][] }>(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${SUBMISSION_TAB}!A1:L1`)}`,
    token,
  );
  const header = existing.values?.[0] ?? [];
  if (header.length === 0) {
    await appendValues(fetchImpl, token, sheetId, [...SHEET_COLUMNS]);
  }
  await appendValues(fetchImpl, token, sheetId, row);
}

async function appendValues(fetchImpl: typeof fetch, token: string, sheetId: string, row: string[]) {
  const range = encodeURIComponent(`${SUBMISSION_TAB}!A:L`);
  await googleJson(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    token,
    { values: [row] },
  );
}

async function googleJson<T>(fetchImpl: typeof fetch, url: string, token: string, body?: unknown): Promise<T> {
  const response = await fetchImpl(url, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => null)) as T | null;
  if (!response.ok || payload === null) {
    throw new SubmissionNotSaved("Google Sheets did not record the submission. Nothing was confirmed.");
  }
  return payload;
}
