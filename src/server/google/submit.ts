import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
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

export type DiskUpload = {
  name: string;
  type: string;
  path: string;
};

export class SubmissionNotSaved extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SubmissionNotSaved";
  }
}

type DriveFile = { id: string; name: string; mimeType?: string; size?: string };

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

export async function requestAccessToken(config: GoogleConfig, fetchImpl: typeof fetch) {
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

export const DATASET_FOLDER_NAME = "Petlens Dataset";
export const INCOMING_VIDEOS_FOLDER_NAME = "01 - Incoming Videos";

export async function findIncomingVideosFolder(token: string, fetchImpl: typeof fetch) {
  const datasets = await queryDrive(
    token,
    `name='${escapeDriveQuery(DATASET_FOLDER_NAME)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    fetchImpl,
  );
  const dataset = datasets[0];
  if (!dataset) {
    throw new SubmissionNotSaved("The Drive folder Petlens Dataset could not be found. Nothing was saved.");
  }
  const incoming = await queryDrive(
    token,
    `name='${escapeDriveQuery(INCOMING_VIDEOS_FOLDER_NAME)}' and '${dataset.id}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    fetchImpl,
  );
  if (!incoming[0]) {
    throw new SubmissionNotSaved("The Drive folder 01 - Incoming Videos could not be found in Petlens Dataset. Nothing was saved.");
  }
  return incoming[0].id;
}

export async function createSubmissionFolder(token: string, submissionId: string, fetchImpl: typeof fetch) {
  const parentId = await findIncomingVideosFolder(token, fetchImpl);
  const existing = await findChildFolder(token, parentId, submissionId, fetchImpl);
  if (existing) return existing;
  return createDriveFolder(token, submissionId, fetchImpl, parentId);
}

export async function createDriveFolder(token: string, name: string, fetchImpl: typeof fetch, parentId?: string) {
  const response = await fetchImpl("https://www.googleapis.com/drive/v3/files", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      name,
      mimeType: "application/vnd.google-apps.folder",
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  const payload = (await response.json().catch(() => null)) as { id?: string } | null;
  if (!response.ok || !payload?.id) {
    throw new SubmissionNotSaved("Drive did not create a folder. Nothing was saved.");
  }
  return payload.id;
}

export async function findSubmissionFolder(token: string, submissionId: string, fetchImpl: typeof fetch) {
  const parentId = await findIncomingVideosFolder(token, fetchImpl);
  return findChildFolder(token, parentId, submissionId, fetchImpl);
}

export async function storeDriveFile(
  token: string,
  submissionFolderId: string,
  relativeName: string,
  diskPath: string,
  mime: string,
  fetchImpl: typeof fetch,
) {
  const parts = relativeName.split("/").filter((part) => part.length > 0);
  const fileName = parts.pop();
  if (!fileName) throw new SubmissionNotSaved("The file name is missing. Nothing was saved.");
  let parentId = submissionFolderId;
  for (const part of parts) {
    parentId = await ensureFolder(token, parentId, part, fetchImpl);
  }
  const existing = await findChildFile(token, parentId, fileName, fetchImpl);
  if (existing) return existing;
  return uploadFromDisk(token, parentId, fileName, diskPath, mime, fetchImpl);
}

async function ensureFolder(token: string, parentId: string, name: string, fetchImpl: typeof fetch) {
  const existing = await findChildFolder(token, parentId, name, fetchImpl);
  if (existing) return existing;
  return createDriveFolder(token, name, fetchImpl, parentId);
}

async function findChildFolder(token: string, parentId: string, name: string, fetchImpl: typeof fetch) {
  const files = await queryDrive(
    token,
    `name='${escapeDriveQuery(name)}' and '${parentId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    fetchImpl,
  );
  return files[0]?.id ?? null;
}

async function findChildFile(token: string, parentId: string, name: string, fetchImpl: typeof fetch) {
  const files = await queryDrive(
    token,
    `name='${escapeDriveQuery(name)}' and '${parentId}' in parents and mimeType!='application/vnd.google-apps.folder' and trashed=false`,
    fetchImpl,
  );
  return files[0]?.id ?? null;
}

export async function submissionByteTotal(token: string, folderId: string, fetchImpl: typeof fetch) {
  const files = await listStoredFiles(token, folderId, fetchImpl);
  return files.reduce((sum, file) => sum + Number(file.size ?? 0), 0);
}

export async function listStoredFiles(token: string, folderId: string, fetchImpl: typeof fetch): Promise<DriveFile[]> {
  const children = await queryDrive(token, `'${folderId}' in parents and trashed=false`, fetchImpl);
  const files: DriveFile[] = [];
  for (const child of children) {
    if (child.mimeType === "application/vnd.google-apps.folder") {
      files.push(...(await listStoredFiles(token, child.id, fetchImpl)));
    } else {
      files.push(child);
    }
  }
  return files;
}

export async function deleteDriveFile(token: string, fileId: string, fetchImpl: typeof fetch) {
  const response = await fetchImpl(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new SubmissionNotSaved("Drive did not remove the empty submission folder.");
}

async function uploadFromDisk(token: string, parentId: string, name: string, diskPath: string, mime: string, fetchImpl: typeof fetch) {
  const size = (await stat(diskPath)).size;
  const started = await fetchImpl("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "x-upload-content-type": mime,
      "x-upload-content-length": String(size),
    },
    body: JSON.stringify({ name, parents: [parentId] }),
  });
  const location = started.headers.get("location");
  if (!started.ok || !location) {
    throw new SubmissionNotSaved(`Drive did not store ${name}. The submission was not recorded.`);
  }
  // One PUT of the whole stream. An interrupted transfer is not resumed; Retry starts a new upload.
  const body = Readable.toWeb(createReadStream(diskPath, { highWaterMark: 64 * 1024 })) as ReadableStream;
  const uploaded = await fetchImpl(location, {
    method: "PUT",
    headers: { "content-length": String(size), "content-type": mime },
    body,
    duplex: "half",
  } as RequestInit);
  const payload = (await uploaded.json().catch(() => null)) as { id?: string } | null;
  if (!uploaded.ok || !payload?.id) {
    throw new SubmissionNotSaved(`Drive did not store ${name}. The submission was not recorded.`);
  }
  return payload.id;
}

export async function upsertSubmissionRow(token: string, sheetId: string, row: string[], fetchImpl: typeof fetch) {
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
  if ((headerRead.values?.[0] ?? []).length === 0) {
    await appendValues(fetchImpl, token, sheetId, [...SHEET_COLUMNS]);
  }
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

async function queryDrive(token: string, query: string, fetchImpl: typeof fetch) {
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name,mimeType,size)&pageSize=1000`;
  const payload = await googleJson<{ files?: DriveFile[] }>(fetchImpl, url, token);
  return payload.files ?? [];
}

function escapeDriveQuery(value: string) {
  return value.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
}

async function googleJson<T>(fetchImpl: typeof fetch, url: string, token: string, body?: unknown, method?: "POST" | "PUT"): Promise<T> {
  const response = await fetchImpl(url, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => null)) as T | null;
  if (!response.ok || payload === null) {
    const message = url.includes("sheets.googleapis.com")
      ? "Google Sheets did not record the submission. Nothing was confirmed."
      : "Google Drive did not accept the request. Nothing was saved.";
    throw new SubmissionNotSaved(message);
  }
  return payload;
}
