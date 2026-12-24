/** OAuth account. The refresh token is the credential. A password is never used. */
export const GOOGLE_ACCOUNT = "petlens.app@gmail.com";

export const SPREADSHEET_NAME = "Data - PETLENS FORM";

/** New rows are appended here. Existing form tabs are never cleared or replaced. */
export const SUBMISSION_TAB = "SUBMISSIONS";

/** Existing form tabs the generic writer must not create or replace. Observed tabs are updated only by syncObservedWorkbook. RESPONSES is never written. */
export const PROTECTED_TABS = ["OWNER DATA", "DOG DATA", "CONSENT", "RESPONSES"] as const;

export const INVENTORY_TABS = ["VIDEO INVENTORY", "DOCUMENT INVENTORY", "DOG INVENTORY", "DOG ENTRIES", "ARCHIVE INVENTORY"] as const;

export const SHEET_COLUMNS = [
  "ID",
  "name",
  "email",
  "organization",
  "field",
  "details",
  "date",
  "video count",
  "document count",
  "Drive references",
  "status",
  "notes",
  "Additional researchers",
] as const;

export const NOT_CONNECTED_MESSAGE =
  "Google Drive and Sheets are not connected for petlens.app@gmail.com. Nothing was saved.";

export type GoogleConfig = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  sheetId: string;
};

export function readGoogleConfig(env: NodeJS.ProcessEnv = process.env): GoogleConfig | null {
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() ?? "";
  const refreshToken = env.GOOGLE_OAUTH_REFRESH_TOKEN?.trim() ?? "";
  const sheetId = env.GOOGLE_SHEET_ID?.trim() ?? "";
  if (!clientId || !clientSecret || !refreshToken || !sheetId) return null;
  return { clientId, clientSecret, refreshToken, sheetId };
}

export type StoredFileResult = {
  name: string;
  ok: boolean;
  fileId?: string;
  message?: string;
  kind?: "video" | "document";
};

export type SubmitResponse =
  | { ok: true; saved: false; connected: true }
  | {
    ok: true;
    saved: false;
    connected: true;
    submissionId: string;
    uploadToken?: string | null;
    alreadyExisted?: boolean;
    files?: StoredFileResult[];
  }
  | { ok: true; saved: false; connected: true; submissionId: string; files: StoredFileResult[] }
  | {
      ok: true;
      saved: true;
      connected: true;
      submissionId: string;
      partial: boolean;
      syncPending: boolean;
      storedInDrive: boolean;
      videoCount: number;
      documentCount: number;
      archiveCount: number;
      failedCount: number;
      organizationName: string;
    }
  | { ok: false; saved: false; connected: false; message: string }
  | { ok: false; saved: false; connected: true; message: string }
  | { ok: false; saved: false; connected: true; submissionId: string; files: StoredFileResult[]; message: string };

export function connectionCheck(env: NodeJS.ProcessEnv = process.env): { status: number; body: SubmitResponse } {
  if (env.PETLENS_ENV !== "production" && env.PETLENS_SKIP_DRIVE === "1") {
    return { status: 200, body: { ok: true, saved: false, connected: true } };
  }
  if (!readGoogleConfig(env)) {
    return { status: 503, body: { ok: false, saved: false, connected: false, message: NOT_CONNECTED_MESSAGE } };
  }
  return { status: 200, body: { ok: true, saved: false, connected: true } };
}

export function isSavedSubmission(
  body: SubmitResponse,
): body is {
  ok: true;
  saved: true;
  connected: true;
  submissionId: string;
  partial: boolean;
  syncPending: boolean;
  storedInDrive: boolean;
  videoCount: number;
  documentCount: number;
  archiveCount: number;
  failedCount: number;
  organizationName: string;
} {
  return (
    body.ok === true &&
    body.saved === true &&
    "submissionId" in body &&
    body.submissionId.trim().length > 0 &&
    "partial" in body &&
    "syncPending" in body
  );
}
