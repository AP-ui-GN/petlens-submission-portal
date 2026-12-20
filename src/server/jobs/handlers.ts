import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { requestAccessToken } from "@/server/google/auth";
import { readGoogleConfig } from "@/server/google/config";
import { probeFile, type TechnicalProbe } from "@/server/media/ffprobe";
import { organizeReviewedVideo } from "@/server/services/organize";
import { syncInventoryTabs } from "@/server/google/sheets-mirror";
import { getPool } from "@/server/db/pool";
import { downloadDriveFile } from "@/server/storage/adapters/google-drive";
import { purgeExpiredSessions } from "@/server/uploads/sessions";
import { claimJobs, finishJob, JOB_LEASE_RENEW_MS, newLeaseOwner, recoverStuckJobs, renewJobLease } from "@/server/jobs/queue";
import { log } from "@/server/log";

type Claimed = { id: number; kind: string; payload: Record<string, unknown>; leaseOwner: string };

export async function runClaimedJob(job: Claimed) {
  const renew = setInterval(() => {
    void renewJobLease(job.id, job.leaseOwner);
  }, JOB_LEASE_RENEW_MS);
  try {
    if (job.kind === "upload.expire") await purgeExpiredSessions();
    else if (job.kind === "sheets.sync") await runSheets(job.payload);
    else if (job.kind === "drive.organize") await organizeReviewedVideo(Number(job.payload.videoId));
    else if (job.kind === "video.probe") await probeVideo(Number(job.payload.videoId));
    else if (job.kind === "archive.extract") await requireFinishedExtraction(Number(job.payload.archiveId));
    else if (job.kind === "storage.reconcile" || job.kind === "storage.verify") await reconcile(Number(job.payload.storageObjectId));
    else throw new Error(`Unknown job ${job.kind}`);
    await finishJob(job.id, job.leaseOwner);
  } catch (error) {
    await finishJob(job.id, job.leaseOwner, error instanceof Error ? error.message : "The job failed.");
  } finally {
    clearInterval(renew);
  }
}

async function runSheets(payload: Record<string, unknown>) {
  const config = readGoogleConfig();
  if (!config) throw new Error("Google Sheets is not connected.");
  const submissionId = typeof payload.submissionId === "string" ? payload.submissionId : undefined;
  await syncInventoryTabs(config, fetch, submissionId);
}

export async function probeVideo(videoId: number, runner?: (filePath: string) => Promise<TechnicalProbe>) {
  const video = await getPool().query<{ storage_object_id: string | null; provider_object_id: string | null; sha256: Buffer | null }>(
    `SELECT v.storage_object_id, so.provider_object_id, so.sha256
     FROM videos v
     LEFT JOIN storage_objects so ON so.id = v.storage_object_id
     WHERE v.id = $1`,
    [videoId],
  );
  const row = video.rows[0];
  await getPool().query(
    `INSERT INTO video_technical_metadata (video_id, status) VALUES ($1, 'pending')
     ON CONFLICT (video_id) DO NOTHING`,
    [videoId],
  );
  if (!row?.storage_object_id) {
    await getPool().query("UPDATE video_technical_metadata SET status = 'unsupported', last_error = 'No stored file' WHERE video_id = $1", [videoId]);
    return;
  }
  let directory: string | null = null;
  try {
    const probed = runner ? await runner("") : await probeStoredFile(row.provider_object_id, (value) => {
      directory = value;
    });
    await getPool().query(
      `UPDATE video_technical_metadata
       SET status = 'succeeded', duration_ms = $2, width = $3, height = $4, frame_rate_num = $5, frame_rate_den = $6,
           fps_average = $7, video_codec = $8, audio_codec = $9, container_format = $10, bit_rate = $11,
           source_sha256 = $12, extractor = 'ffprobe', extractor_version = $13, raw = $14::jsonb, extracted_at = now(), last_error = NULL
       WHERE video_id = $1`,
      [
        videoId,
        probed.durationMs,
        probed.width,
        probed.height,
        probed.frameRateNum,
        probed.frameRateDen,
        probed.fpsAverage,
        probed.videoCodec,
        probed.audioCodec,
        probed.containerFormat,
        probed.bitRate,
        row.sha256,
        probed.version,
        JSON.stringify(probed.raw),
      ],
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "ffprobe failed";
    await getPool().query(
      `UPDATE video_technical_metadata SET status = 'failed', last_error = $2 WHERE video_id = $1`,
      [videoId, message],
    );
    throw error;
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}

async function probeStoredFile(providerObjectId: string | null, rememberDirectory: (directory: string) => void) {
  if (!providerObjectId || providerObjectId.startsWith("local-")) {
    throw new Error("Technical metadata is unavailable. The stored file is not on this machine.");
  }
  const config = readGoogleConfig();
  if (!config) throw new Error("Technical metadata is unavailable. Google Drive is not connected.");
  const directory = await mkdtemp(path.join(tmpdir(), "petlens-probe-"));
  rememberDirectory(directory);
  const sample = path.join(directory, "source");
  const token = await requestAccessToken(config, fetch);
  await downloadDriveFile(token, providerObjectId, sample, fetch);
  return probeFile(sample);
}

async function requireFinishedExtraction(archiveId: number) {
  const archive = await getPool().query<{ status: string }>("SELECT status FROM archives WHERE id = $1", [archiveId]);
  if (archive.rows[0]?.status === "extracted") return;
  throw new Error("Archive extraction has not finished. The archive was not marked extracted.");
}

async function reconcile(storageObjectId: number) {
  if (!Number.isFinite(storageObjectId)) throw new Error("The stored file was not verified.");
  const row = await getPool().query<{ provider_object_id: string | null }>(
    "SELECT provider_object_id FROM storage_objects WHERE id = $1",
    [storageObjectId],
  );
  const fileId = row.rows[0]?.provider_object_id;
  if (!fileId || fileId.startsWith("local-")) throw new Error("The stored file was not verified.");
  const config = readGoogleConfig();
  if (!config) throw new Error("The stored file was not verified. Google Drive is not connected.");
  const token = await requestAccessToken(config, fetch);
  const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,trashed`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error("Drive did not confirm the stored file.");
  const body = (await response.json()) as { id?: string; trashed?: boolean };
  if (body.trashed || body.id !== fileId) throw new Error("Drive did not confirm the stored file.");
  await getPool().query("UPDATE storage_objects SET last_verified_at = now() WHERE id = $1", [storageObjectId]);
}

export async function workerOnce() {
  await recoverStuckJobs();
  let count = 0;
  for (let index = 0; index < 5; index += 1) {
    const jobs = await claimJobs(1, newLeaseOwner());
    const job = jobs[0];
    if (!job) break;
    await runClaimedJob(job);
    count += 1;
  }
  return count;
}

export async function workerLoop(input?: { once?: boolean; sleepMs?: number; signal?: AbortSignal }) {
  const sleepMs = input?.sleepMs ?? 2000;
  while (!input?.signal?.aborted) {
    const count = await workerOnce();
    log("info", "worker.batch", { count });
    if (input?.once) return;
    await new Promise((resolve) => setTimeout(resolve, sleepMs));
  }
}
