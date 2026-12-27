import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { getPool } from "@/server/db/pool";
import { enqueueJob } from "@/server/jobs/queue";
import { downloadStoredObject } from "@/server/storage/download";
import { isHistoricalProvider } from "@/server/storage/download";
import { putStoredBytes } from "@/server/storage/put";
import { writeStoredZip } from "@/server/storage/zip-store";
import { currentStorage } from "@/server/storage/runtime";
import { videoDetail, documentDetail } from "@/server/services/data-center";
import type { DataCenterScope } from "@/server/services/data-center-access";
import { sanitizeFilename } from "@/server/storage/naming";

const MAX_FILES = 50;
const TTL_MS = 24 * 60 * 60 * 1000;

export async function requestBulkDownload(scope: DataCenterScope, files: Array<{ kind: string; publicId: string }>) {
  if (files.length === 0) throw new Error("Select at least one file.");
  if (files.length > MAX_FILES) throw new Error("A bulk download can include at most 50 files.");
  const refs = [];
  for (const file of files) {
    const detail = file.kind === "document" ? await documentDetail(file.publicId, scope) : await videoDetail(file.publicId, scope);
    if (!detail?.provider_object_id || isHistoricalProvider(String(detail.provider ?? ""))) {
      throw new Error("One or more selected files are not available.");
    }
    refs.push({
      kind: file.kind === "document" ? "document" : "video",
      publicId: file.publicId,
      filename: sanitizeFilename(String(detail.original_filename ?? file.publicId)),
      provider: String(detail.provider ?? ""),
      objectId: String(detail.provider_object_id),
    });
  }
  const publicId = `BLK-${randomBytes(6).toString("hex")}`;
  const actor = actorFromScope(scope);
  await getPool().query(
    `INSERT INTO bulk_downloads (public_id, actor_kind, actor_id, status, file_refs)
     VALUES ($1, $2, $3, 'queued', $4::jsonb)`,
    [publicId, actor.kind, actor.id, JSON.stringify(refs)],
  );
  await enqueueJob("bulk.zip", { publicId });
  return { publicId, status: "queued" as const };
}

export async function buildBulkDownload(publicId: string) {
  const row = await getPool().query<{
    id: string;
    status: string;
    file_refs: Array<{ filename: string; provider: string; objectId: string; publicId: string }>;
  }>("SELECT id::text, status, file_refs FROM bulk_downloads WHERE public_id = $1", [publicId]);
  const download = row.rows[0];
  if (!download) throw new Error("The bulk download was not found.");
  await getPool().query("UPDATE bulk_downloads SET status = 'running' WHERE id = $1", [download.id]);
  const directory = await mkdtemp(path.join(tmpdir(), "petlens-bulk-"));
  try {
    const files = [];
    for (const [index, file] of download.file_refs.entries()) {
      const dest = path.join(directory, `${index}-${file.filename}`);
      await downloadStoredObject(file.objectId, dest, file.provider);
      files.push({ name: `${file.publicId}-${file.filename}`, path: dest });
    }
    const zipPath = path.join(directory, "archive.zip");
    await writeStoredZip(zipPath, files);
    const bytes = await readFile(zipPath);
    const key = await putStoredBytes({
      container: `bulk/${publicId}`,
      name: "archive.zip",
      bytes,
      mimeType: "application/zip",
    });
    const sha256 = createHash("sha256").update(bytes).digest();
    await getPool().query(
      `UPDATE bulk_downloads
       SET status = 'ready', object_key = $2, size_bytes = $3, sha256 = $4, completed_at = now(),
           expires_at = now() + ($5 || ' milliseconds')::interval, last_error = NULL
       WHERE id = $1`,
      [download.id, key, bytes.byteLength, sha256, String(TTL_MS)],
    );
  } catch (error) {
    await getPool().query(
      "UPDATE bulk_downloads SET status = 'failed', last_error = $2 WHERE id = $1",
      [download.id, error instanceof Error ? error.message : "The archive failed."],
    );
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function bulkDownloadForActor(publicId: string, scope: DataCenterScope) {
  const actor = actorFromScope(scope);
  const row = await getPool().query<{
    public_id: string;
    status: string;
    object_key: string | null;
    size_bytes: string | null;
    expires_at: string | null;
  }>(
    `SELECT public_id, status, object_key, size_bytes::text, expires_at::text
     FROM bulk_downloads
     WHERE public_id = $1 AND actor_kind = $2 AND actor_id = $3`,
    [publicId, actor.kind, actor.id],
  );
  return row.rows[0] ?? null;
}

export async function expireBulkDownloads(now = new Date()) {
  const expired = await getPool().query<{ id: string; object_key: string | null }>(
    `SELECT id::text, object_key FROM bulk_downloads
     WHERE status = 'ready' AND expires_at IS NOT NULL AND expires_at < $1`,
    [now.toISOString()],
  );
  const storage = currentStorage();
  for (const row of expired.rows) {
    if (row.object_key) await storage.delete({ provider: storage.name, id: row.object_key }).catch(() => undefined);
    await getPool().query("UPDATE bulk_downloads SET status = 'expired', object_key = NULL WHERE id = $1", [row.id]);
  }
}

function actorFromScope(scope: DataCenterScope) {
  if (scope.kind === "all") return { kind: "admin" as const, id: scope.adminId };
  if (scope.kind === "dataset") return { kind: "dataset" as const, id: scope.userId };
  return { kind: "portal" as const, id: scope.accountId };
}
