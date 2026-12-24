import { writeFileSync } from "node:fs";
import { loadLocalEnv } from "../src/server/env-file";
import { readGoogleConfig } from "../src/server/google/config";
import { assertPetLensAccount, requestAccessToken } from "../src/server/google/auth";
import { googleJson } from "../src/server/google/http";
import {
  DISPOSABLE_FOLDER_NAMES,
  DISPOSABLE_ROOT_NAME,
  DISPOSABLE_SHEET_TITLE,
  OPERATIONAL_ROOT_NAME,
} from "../src/server/google/disposable-preflight";

loadLocalEnv();

async function main() {
  if (process.env.PETLENS_CREATE_DISPOSABLE_GOOGLE !== "1") {
    console.log(JSON.stringify({ status: "BLOCKED", liveCalls: 0, reason: "Set PETLENS_CREATE_DISPOSABLE_GOOGLE=1 to create disposable resources." }));
    process.exit(2);
  }
  const config = readGoogleConfig({
    ...process.env,
    GOOGLE_SHEET_ID: process.env.GOOGLE_SHEET_ID || "unused-for-create",
  });
  if (!process.env.GOOGLE_OAUTH_CLIENT_ID || !process.env.GOOGLE_OAUTH_CLIENT_SECRET || !process.env.GOOGLE_OAUTH_REFRESH_TOKEN) {
    console.log(JSON.stringify({ status: "BLOCKED", liveCalls: 0, reason: "Google OAuth values are missing. Nothing was created." }));
    process.exit(2);
  }
  if (!config) {
    console.log(JSON.stringify({ status: "BLOCKED", liveCalls: 0, reason: "Google OAuth values are missing. Nothing was created." }));
    process.exit(2);
  }
  const token = await requestAccessToken(config, fetch);
  const account = await assertPetLensAccount(token, fetch);
  const operational = await findFolderByName(token, OPERATIONAL_ROOT_NAME);
  const rootId = (await findFolderByName(token, DISPOSABLE_ROOT_NAME)) ?? (await createFolder(token, DISPOSABLE_ROOT_NAME));
  if (operational && rootId === operational) {
    throw new Error("The disposable root resolved to the operational dataset. Nothing was created.");
  }
  const root = await readFolder(token, rootId);
  if (root.name !== DISPOSABLE_ROOT_NAME || (root.parents ?? []).includes(operational ?? "")) {
    throw new Error("The disposable root is not isolated from the operational dataset. Nothing further was created.");
  }
  const incoming = await ensureChild(token, rootId, DISPOSABLE_FOLDER_NAMES.incoming);
  const approved = await ensureChild(token, rootId, DISPOSABLE_FOLDER_NAMES.approved);
  const rejected = await ensureChild(token, rootId, DISPOSABLE_FOLDER_NAMES.rejected);
  await ensureChild(token, rootId, DISPOSABLE_FOLDER_NAMES.information);
  const sheetId = (await findSpreadsheet(token, DISPOSABLE_SHEET_TITLE)) ?? (await createSpreadsheet(token));
  writeFileSync(
    ".env.disposable.local",
    [
      "PETLENS_DISPOSABLE_GOOGLE=1",
      `GOOGLE_OAUTH_CLIENT_ID=${process.env.GOOGLE_OAUTH_CLIENT_ID}`,
      `GOOGLE_OAUTH_CLIENT_SECRET=${process.env.GOOGLE_OAUTH_CLIENT_SECRET}`,
      `GOOGLE_OAUTH_REFRESH_TOKEN=${process.env.GOOGLE_OAUTH_REFRESH_TOKEN}`,
      `GOOGLE_SHEET_ID=${sheetId}`,
      `GOOGLE_DATASET_ROOT_FOLDER_ID=${rootId}`,
      `GOOGLE_INCOMING_FOLDER_ID=${incoming}`,
      `GOOGLE_APPROVED_FOLDER_ID=${approved}`,
      `GOOGLE_REJECTED_FOLDER_ID=${rejected}`,
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
  console.log(JSON.stringify({
    status: "CREATED",
    account,
    rootName: DISPOSABLE_ROOT_NAME,
    spreadsheetTitle: DISPOSABLE_SHEET_TITLE,
    envFile: ".env.disposable.local",
    note: "Ids were written only to the gitignored env file. They were not printed.",
  }));
}

async function findFolderByName(token: string, name: string) {
  const query = encodeURIComponent(`name = '${name.replaceAll("'", "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
  const result = await googleJson<{ files?: { id?: string; parents?: string[] }[] }>(
    fetch,
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,parents)&pageSize=10`,
    token,
  );
  const files = result.files ?? [];
  if (files.length > 1) throw new Error(`More than one folder is named ${name}. Nothing was created.`);
  return files[0]?.id ?? null;
}

async function ensureChild(token: string, parentId: string, name: string) {
  const query = encodeURIComponent(`name = '${name.replaceAll("'", "\\'")}' and '${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
  const result = await googleJson<{ files?: { id?: string }[] }>(
    fetch,
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id)&pageSize=10`,
    token,
  );
  const files = result.files ?? [];
  if (files.length > 1) throw new Error(`More than one child folder is named ${name}. Nothing was created.`);
  if (files[0]?.id) return files[0].id;
  return createFolder(token, name, parentId);
}

async function createFolder(token: string, name: string, parentId?: string) {
  const created = await googleJson<{ id?: string }>(
    fetch,
    "https://www.googleapis.com/drive/v3/files?fields=id",
    token,
    {
      name,
      mimeType: "application/vnd.google-apps.folder",
      ...(parentId ? { parents: [parentId] } : {}),
    },
  );
  if (!created.id) throw new Error("Drive did not create the disposable folder.");
  return created.id;
}

async function readFolder(token: string, id: string) {
  return googleJson<{ name?: string; parents?: string[] }>(
    fetch,
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,name,parents,trashed`,
    token,
  );
}

async function findSpreadsheet(token: string, title: string) {
  const query = encodeURIComponent(`name = '${title.replaceAll("'", "\\'")}' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`);
  const result = await googleJson<{ files?: { id?: string }[] }>(
    fetch,
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id)&pageSize=10`,
    token,
  );
  const files = result.files ?? [];
  if (files.length > 1) throw new Error("More than one disposable spreadsheet exists. Nothing was created.");
  return files[0]?.id ?? null;
}

async function createSpreadsheet(token: string) {
  const created = await googleJson<{ spreadsheetId?: string }>(
    fetch,
    "https://sheets.googleapis.com/v4/spreadsheets",
    token,
    { properties: { title: DISPOSABLE_SHEET_TITLE } },
  );
  if (!created.spreadsheetId) throw new Error("Sheets did not create the disposable spreadsheet.");
  return created.spreadsheetId;
}

main().catch((error) => {
  console.log(JSON.stringify({ status: "BLOCKED", reason: error instanceof Error ? error.message : "Disposable resource creation failed." }));
  process.exit(2);
});
