import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { getPool } from "@/server/db/pool";
import { downloadStoredObject, isHistoricalProvider } from "@/server/storage/download";
import { extractFrames } from "@/server/media/frames";
import { putStoredBytes } from "@/server/storage/put";

export async function generateVideoThumbnail(videoId: number) {
  const video = await getPool().query<{
    public_id: string;
    thumbnail_object_key: string | null;
    provider: string | null;
    provider_object_id: string | null;
  }>(
    `SELECT v.public_id, v.thumbnail_object_key, so.provider, so.provider_object_id
     FROM videos v
     LEFT JOIN storage_objects so ON so.id = v.storage_object_id
     WHERE v.id = $1`,
    [videoId],
  );
  const row = video.rows[0];
  if (!row?.provider_object_id || isHistoricalProvider(row.provider) || row.thumbnail_object_key) return row?.thumbnail_object_key ?? null;
  const directory = await mkdtemp(path.join(tmpdir(), "petlens-thumb-"));
  try {
    const source = path.join(directory, "source");
    await downloadStoredObject(row.provider_object_id, source, row.provider ?? undefined);
    const frames = await extractFrames(source, path.join(directory, "frames"), [0]);
    const frame = frames[0];
    if (!frame) return null;
    const bytes = await readFile(frame.path);
    const key = await putStoredBytes({
      container: `thumbnails/${row.public_id}`,
      name: "preview.jpg",
      bytes,
      mimeType: "image/jpeg",
    });
    await getPool().query("UPDATE videos SET thumbnail_object_key = $2, updated_at = now() WHERE id = $1", [videoId, key]);
    return key;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
