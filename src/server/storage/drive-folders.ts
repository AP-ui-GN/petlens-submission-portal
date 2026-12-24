import { SubmissionNotSaved } from "@/server/google/errors";
import { googleJson } from "@/server/google/http";

export const DRIVE_FOLDER_ENV = [
  "GOOGLE_DATASET_ROOT_FOLDER_ID",
  "GOOGLE_INCOMING_FOLDER_ID",
  "GOOGLE_APPROVED_FOLDER_ID",
  "GOOGLE_REJECTED_FOLDER_ID",
] as const;

export type DriveFolderConfig = {
  rootId: string;
  incomingId: string;
  approvedId: string;
  rejectedId: string;
};

type FolderMeta = { id?: string; mimeType?: string; trashed?: boolean; parents?: string[] };

/** Reads the active Drive hierarchy. There is no name lookup and no fallback id. */
export function readDriveFolderConfig(env: NodeJS.ProcessEnv = process.env): DriveFolderConfig | null {
  const rootId = env.GOOGLE_DATASET_ROOT_FOLDER_ID?.trim() ?? "";
  const incomingId = env.GOOGLE_INCOMING_FOLDER_ID?.trim() ?? "";
  const approvedId = env.GOOGLE_APPROVED_FOLDER_ID?.trim() ?? "";
  const rejectedId = env.GOOGLE_REJECTED_FOLDER_ID?.trim() ?? "";
  if (!rootId || !incomingId || !approvedId || !rejectedId) return null;
  return { rootId, incomingId, approvedId, rejectedId };
}

export async function findIncomingVideosFolder(token: string, fetchImpl: typeof fetch, env: NodeJS.ProcessEnv = process.env) {
  const config = configured(env, "saved");
  if (env.PETLENS_DISPOSABLE_GOOGLE === "1") {
    const { assertDisposableGoogleReady } = await import("@/server/google/disposable-preflight");
    await assertDisposableGoogleReady(fetchImpl, env);
  }
  await assertFolderInsideRoot(token, config.incomingId, config.rootId, fetchImpl, "saved");
  return config.incomingId;
}

export async function reviewDestinationFolder(
  token: string,
  decision: "approved" | "rejected",
  fetchImpl: typeof fetch,
  env: NodeJS.ProcessEnv = process.env,
) {
  const config = configured(env, "moved");
  const folderId = decision === "approved" ? config.approvedId : config.rejectedId;
  await assertFolderInsideRoot(token, folderId, config.rootId, fetchImpl, "moved");
  return folderId;
}

function configured(env: NodeJS.ProcessEnv, action: "saved" | "moved") {
  const config = readDriveFolderConfig(env);
  if (!config) throw new SubmissionNotSaved(`The Drive folders are not configured. Nothing was ${action}.`);
  return config;
}

export async function assertFolderInsideRoot(
  token: string,
  folderId: string,
  rootId: string,
  fetchImpl: typeof fetch,
  action: "saved" | "moved",
) {
  await readFolder(token, rootId, fetchImpl, action);
  if (folderId === rootId) throw outside(action);
  let id = folderId;
  const seen = new Set<string>();
  for (let depth = 0; depth < 8; depth += 1) {
    if (seen.has(id)) throw outside(action);
    seen.add(id);
    const folder = await readFolder(token, id, fetchImpl, action);
    const parents = folder.parents ?? [];
    if (parents.length !== 1 || !parents[0]) throw outside(action);
    if (parents[0] === rootId) return;
    id = parents[0];
  }
  throw outside(action);
}

async function readFolder(token: string, id: string, fetchImpl: typeof fetch, action: "saved" | "moved") {
  let meta: FolderMeta;
  try {
    meta = await googleJson<FolderMeta>(
      fetchImpl,
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,mimeType,trashed,parents`,
      token,
    );
  } catch {
    throw new SubmissionNotSaved(`The configured Drive folder could not be verified. Nothing was ${action}.`);
  }
  if (meta.trashed || meta.id !== id || meta.mimeType !== "application/vnd.google-apps.folder") {
    throw new SubmissionNotSaved(`The configured Drive folder could not be verified. Nothing was ${action}.`);
  }
  return meta;
}

function outside(action: "saved" | "moved") {
  return new SubmissionNotSaved(`The Drive folder is outside the configured root. Nothing was ${action}.`);
}
