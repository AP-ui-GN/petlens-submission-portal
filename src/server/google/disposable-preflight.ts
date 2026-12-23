import { GOOGLE_ACCOUNT, SPREADSHEET_NAME, readGoogleConfig, type GoogleConfig } from "@/server/google/config";
import { assertPetLensAccount, requestAccessToken } from "@/server/google/auth";
import { SubmissionNotSaved } from "@/server/google/errors";
import { googleJson } from "@/server/google/http";
import { OBSERVED_WORKBOOK_HEADERS, BATCH_SUBMISSIONS_HEADER } from "@/server/google/workbook-tabs";
import { assertFolderInsideRoot, readDriveFolderConfig } from "@/server/storage/drive-folders";

export const DISPOSABLE_ROOT_NAME = "PetLens Disposable Test Dataset";
export const DISPOSABLE_SHEET_TITLE = "PetLens Disposable Test Sheet";
export const OPERATIONAL_ROOT_NAME = "Petlens Dataset";

export const DISPOSABLE_FOLDER_NAMES = {
  incoming: "01 - Incoming Videos",
  approved: "02 - Approved Videos",
  rejected: "03 - Rejected Videos",
  information: "04 - Test Dataset Information",
} as const;

const EXPECTED_HEADERS: Record<string, readonly string[]> = {
  SUBMISSIONS: ["ID", "name", "email", "organization", "field", "details", "date", "video count", "document count", "Drive references", "status", "notes", "Additional researchers"],
  "OWNER DATA": OBSERVED_WORKBOOK_HEADERS["OWNER DATA"],
  "DOG DATA": OBSERVED_WORKBOOK_HEADERS["DOG DATA"],
  CONSENT: OBSERVED_WORKBOOK_HEADERS.CONSENT,
  "BATCH SUBMISSIONS": BATCH_SUBMISSIONS_HEADER,
  "VIDEO INVENTORY": [
    "Video ID", "Submission ID", "Dog ID", "Original filename", "File size", "Review",
    "Recording date", "Recording date status", "Surface", "Surface status", "Camera angle", "Camera angle status",
    "Gait", "Gait status", "Slow motion", "Slow motion status", "Duration ms", "Width", "Height", "FPS",
    "Drive file id", "Drive link", "SHA-256",
    "Movement direction", "Movement direction status", "Visible limbs", "Visible limbs status",
    "Whole dog visible", "Whole dog visible status", "Camera position", "Camera position status",
    "Video quality", "Video quality status", "Lighting", "Lighting status",
    "Recording device", "Recording device status",
  ],
  "DOCUMENT INVENTORY": ["Document ID", "Submission ID", "Original filename", "Category", "Description", "File size", "Drive file id", "Drive link", "SHA-256"],
  "DOG INVENTORY": ["Dog ID", "Status", "Confirmed breed", "Entry count"],
  "DOG ENTRIES": ["Dog ID", "Submission ID", "Label", "Claimed Dog ID", "Breed", "Breed status", "Age months", "Age status", "Weight kg", "Weight status", "Video IDs", "Notes"],
  "ARCHIVE INVENTORY": ["Archive row", "Submission ID", "Status", "Original filename", "Drive file id", "Drive link", "SHA-256"],
};

type FolderMeta = {
  id?: string;
  name?: string;
  mimeType?: string;
  trashed?: boolean;
  parents?: string[];
  capabilities?: { canEdit?: boolean; canAddChildren?: boolean };
};

export type DisposablePreflight = {
  account: string;
  rootName: string;
  spreadsheetTitle: string;
  tabs: string[];
  missingTabs: string[];
};

let cachedKey = "";

export function disposableModeEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.PETLENS_DISPOSABLE_GOOGLE === "1";
}

export async function assertDisposableGoogleReady(fetchImpl: typeof fetch = fetch, env: NodeJS.ProcessEnv = process.env) {
  if (!disposableModeEnabled(env)) return null;
  const key = [
    env.GOOGLE_SHEET_ID,
    env.GOOGLE_DATASET_ROOT_FOLDER_ID,
    env.GOOGLE_INCOMING_FOLDER_ID,
    env.GOOGLE_APPROVED_FOLDER_ID,
    env.GOOGLE_REJECTED_FOLDER_ID,
  ].join("|");
  if (cachedKey === key) return null;
  const result = await runDisposablePreflight(fetchImpl, env);
  cachedKey = key;
  return result;
}

export async function runDisposablePreflight(fetchImpl: typeof fetch = fetch, env: NodeJS.ProcessEnv = process.env): Promise<DisposablePreflight> {
  if (!disposableModeEnabled(env)) {
    throw new SubmissionNotSaved("Disposable Google mode is not enabled. Nothing was saved.");
  }
  const config = readGoogleConfig(env);
  const folders = readDriveFolderConfig(env);
  if (!config || !folders) {
    throw new SubmissionNotSaved("Disposable Google ids are incomplete. Nothing was saved.");
  }
  const token = await requestAccessToken(config, fetchImpl);
  const account = await assertPetLensAccount(token, fetchImpl);
  const root = await readFolder(token, folders.rootId, fetchImpl);
  if (root.name === OPERATIONAL_ROOT_NAME || root.name !== DISPOSABLE_ROOT_NAME) {
    throw new SubmissionNotSaved("The configured Drive root is not the disposable test dataset. Nothing was saved.");
  }
  if (root.capabilities?.canEdit !== true) {
    throw new SubmissionNotSaved("The Google account cannot edit the disposable test root. Nothing was saved.");
  }
  await assertNamedChild(token, folders.incomingId, folders.rootId, DISPOSABLE_FOLDER_NAMES.incoming, fetchImpl);
  await assertNamedChild(token, folders.approvedId, folders.rootId, DISPOSABLE_FOLDER_NAMES.approved, fetchImpl);
  await assertNamedChild(token, folders.rejectedId, folders.rootId, DISPOSABLE_FOLDER_NAMES.rejected, fetchImpl);
  const spreadsheet = await googleJson<{ properties?: { title?: string }; sheets?: { properties?: { title?: string } }[] }>(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}?fields=properties.title,sheets.properties.title`,
    token,
  );
  const title = spreadsheet.properties?.title ?? "";
  if (title === SPREADSHEET_NAME || title !== DISPOSABLE_SHEET_TITLE) {
    throw new SubmissionNotSaved("The configured spreadsheet is not the disposable test sheet. Nothing was saved.");
  }
  const tabs = (spreadsheet.sheets ?? []).map((sheet) => sheet.properties?.title ?? "").filter(Boolean);
  for (const tab of tabs) {
    const expected = EXPECTED_HEADERS[tab];
    if (!expected) continue;
    const header = await readHeader(config, token, tab, fetchImpl);
    if (header.some((cell) => cell.trim()) && !sameHeader(header, expected) && !upgradeableHeader(tab, header)) {
      throw new SubmissionNotSaved(`The disposable sheet tab ${tab} has a different header. Nothing was saved.`);
    }
  }
  const missingTabs = Object.keys(EXPECTED_HEADERS).filter((tab) => !tabs.includes(tab));
  return { account, rootName: root.name ?? "", spreadsheetTitle: title, tabs, missingTabs };
}

async function assertNamedChild(token: string, folderId: string, rootId: string, expectedName: string, fetchImpl: typeof fetch) {
  await assertFolderInsideRoot(token, folderId, rootId, fetchImpl, "saved");
  const folder = await readFolder(token, folderId, fetchImpl);
  if (folder.name !== expectedName) {
    throw new SubmissionNotSaved("A disposable Drive folder does not have the expected name. Nothing was saved.");
  }
  if (folder.capabilities?.canAddChildren !== true) {
    throw new SubmissionNotSaved("The Google account cannot add files to a disposable folder. Nothing was saved.");
  }
}

async function readFolder(token: string, id: string, fetchImpl: typeof fetch) {
  const meta = await googleJson<FolderMeta>(
    fetchImpl,
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,name,mimeType,trashed,parents,capabilities(canEdit,canAddChildren)`,
    token,
  );
  if (meta.trashed || meta.id !== id || meta.mimeType !== "application/vnd.google-apps.folder") {
    throw new SubmissionNotSaved("A disposable Drive folder could not be verified. Nothing was saved.");
  }
  return meta;
}

async function readHeader(config: GoogleConfig, token: string, tab: string, fetchImpl: typeof fetch) {
  const values = await googleJson<{ values?: string[][] }>(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}/values/${encodeURIComponent(`${tab}!A1:AZ1`)}`,
    token,
  );
  return (values.values?.[0] ?? []).map((cell) => String(cell));
}

function sameHeader(current: string[], expected: readonly string[]) {
  return current.length === expected.length && expected.every((cell, index) => current[index] === cell);
}

function upgradeableHeader(tab: string, header: string[]) {
  const previous: Record<string, readonly (readonly string[])[]> = {
    SUBMISSIONS: [["ID", "name", "email", "organization", "field", "details", "date", "video count", "document count", "Drive references", "status", "notes"]],
    "VIDEO INVENTORY": [
      ["Video ID", "Submission ID", "Original filename", "Review", "Drive file id", "Drive link", "SHA-256"],
      [
        "Video ID", "Submission ID", "Dog ID", "Original filename", "File size", "Review",
        "Recording date", "Recording date status", "Surface", "Surface status", "Camera angle", "Camera angle status",
        "Gait", "Gait status", "Slow motion", "Slow motion status", "Duration ms", "Width", "Height", "FPS",
        "Drive file id", "Drive link", "SHA-256",
      ],
    ],
    "DOG ENTRIES": [
      ["Dog ID", "Submission ID", "Label", "Claimed Dog ID"],
      ["Dog ID", "Submission ID", "Label", "Claimed Dog ID", "Breed", "Breed status", "Age months", "Age status", "Weight kg", "Weight status", "Video IDs"],
    ],
  };
  return (previous[tab] ?? []).some((candidate) => sameHeader(header, candidate));
}

export function expectedDisposableAccount() {
  return GOOGLE_ACCOUNT;
}
