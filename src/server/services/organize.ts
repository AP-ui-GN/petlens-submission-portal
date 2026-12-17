import { readGoogleConfig } from "@/server/google/config";
import { getPool } from "@/server/db/pool";
import {
  APPROVED_VIDEOS_FOLDER_NAME,
  GoogleDriveStorage,
  REJECTED_VIDEOS_FOLDER_NAME,
  findDatasetChildFolder,
} from "@/server/storage/adapters/google-drive";
import { requestAccessToken } from "@/server/google/auth";

/** Moves an approved or rejected video into the existing dataset folder. Does not create those folders. */
export async function organizeReviewedVideo(videoId: number, fetchImpl: typeof fetch = fetch) {
  const video = await getPool().query<{
    review_status: string;
    organization_status: string;
    provider_object_id: string | null;
  }>(
    `SELECT v.review_status, v.organization_status, so.provider_object_id
     FROM videos v
     LEFT JOIN storage_objects so ON so.id = v.storage_object_id
     WHERE v.id = $1`,
    [videoId],
  );
  const row = video.rows[0];
  if (!row) throw new Error("The video does not exist.");
  if (row.organization_status === "organized") return { organized: true, already: true };
  if (row.review_status !== "approved" && row.review_status !== "rejected") return { organized: false, already: false };
  if (!row.provider_object_id) throw new Error("The video has no stored Drive file.");
  const config = readGoogleConfig();
  if (!config) throw new Error("Google Drive is not connected.");
  const destinationName = row.review_status === "approved" ? APPROVED_VIDEOS_FOLDER_NAME : REJECTED_VIDEOS_FOLDER_NAME;
  try {
    const token = await requestAccessToken(config, fetchImpl);
    const folderId = await findDatasetChildFolder(token, destinationName, fetchImpl);
    const storage = new GoogleDriveStorage(config, fetchImpl);
    await storage.move({ provider: "gdrive", id: row.provider_object_id }, { provider: "gdrive", id: folderId });
    await getPool().query("UPDATE videos SET organization_status = 'organized', updated_at = now() WHERE id = $1", [videoId]);
    return { organized: true, already: false };
  } catch (error) {
    await getPool().query("UPDATE videos SET organization_status = 'failed', updated_at = now() WHERE id = $1", [videoId]);
    throw error;
  }
}
