export const DRIVE = {
  root: "root-disposable",
  incoming: "incoming-disposable",
  approved: "approved-disposable",
  rejected: "rejected-disposable",
} as const;

const FOLDER_ENV = [
  "GOOGLE_DATASET_ROOT_FOLDER_ID",
  "GOOGLE_INCOMING_FOLDER_ID",
  "GOOGLE_APPROVED_FOLDER_ID",
  "GOOGLE_REJECTED_FOLDER_ID",
] as const;

const PARENTS: Record<string, string[]> = {
  [DRIVE.root]: [],
  [DRIVE.incoming]: [DRIVE.root],
  [DRIVE.approved]: [DRIVE.root],
  [DRIVE.rejected]: [DRIVE.root],
};

/** Answers files.get for the disposable hierarchy. Returns null for every other URL. */
export function disposableFolderResponse(url: string) {
  const match = url.match(/\/drive\/v3\/files\/([^?]+)\?fields=id,mimeType,trashed,parents/);
  if (!match) return null;
  const id = decodeURIComponent(match[1] ?? "");
  const parents = PARENTS[id];
  if (!parents) return null;
  return Response.json({
    id,
    mimeType: "application/vnd.google-apps.folder",
    trashed: false,
    parents,
  });
}

export function useDisposableDriveEnv() {
  const previous = Object.fromEntries(FOLDER_ENV.map((name) => [name, process.env[name]]));
  process.env.GOOGLE_DATASET_ROOT_FOLDER_ID = DRIVE.root;
  process.env.GOOGLE_INCOMING_FOLDER_ID = DRIVE.incoming;
  process.env.GOOGLE_APPROVED_FOLDER_ID = DRIVE.approved;
  process.env.GOOGLE_REJECTED_FOLDER_ID = DRIVE.rejected;
  return () => restoreFolderEnv(previous);
}

export function clearDriveFolderEnv() {
  const previous = Object.fromEntries(FOLDER_ENV.map((name) => [name, process.env[name]]));
  for (const name of FOLDER_ENV) delete process.env[name];
  return () => restoreFolderEnv(previous);
}

function restoreFolderEnv(previous: Record<string, string | undefined>) {
  for (const name of FOLDER_ENV) {
    const value = previous[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}
