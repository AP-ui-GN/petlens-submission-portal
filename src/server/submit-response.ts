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

export function isSavedSubmission(
  body: SubmitResponse,
): body is Extract<SubmitResponse, { saved: true }> {
  return body.ok === true && body.saved === true && "submissionId" in body && body.submissionId.trim().length > 0;
}

export function storageConnectionCheck() {
  return { status: 200, body: { ok: true as const, saved: false as const, connected: true as const } };
}
