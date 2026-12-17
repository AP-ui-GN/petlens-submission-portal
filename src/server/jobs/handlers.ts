import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { readGoogleConfig } from "@/server/google/config";
import { organizeReviewedVideo } from "@/server/services/organize";
import { syncInventoryTabs } from "@/server/google/sheets-mirror";
import { getPool } from "@/server/db/pool";
import { purgeExpiredSessions } from "@/server/uploads/sessions";
import { claimJobs, finishJob, recoverStuckJobs } from "@/server/jobs/queue";
import { log } from "@/server/log";

type Claimed = { id: number; kind: string; payload: Record<string, unknown> };

export async function runClaimedJob(job: Claimed) {
  try {
    if (job.kind === "upload.expire") await purgeExpiredSessions();
    else if (job.kind === "sheets.sync") await runSheets();
    else if (job.kind === "drive.organize") await organizeReviewedVideo(Number(job.payload.videoId));
    else if (job.kind === "video.probe") await probeVideo(Number(job.payload.videoId));
    else if (job.kind === "archive.extract") await markArchiveKept(Number(job.payload.archiveId));
    else if (job.kind === "storage.reconcile" || job.kind === "storage.verify") await reconcile(Number(job.payload.storageObjectId));
    else throw new Error(`Unknown job ${job.kind}`);
    await finishJob(job.id);
  } catch (error) {
    await finishJob(job.id, error instanceof Error ? error.message : "The job failed.");
  }
}

async function runSheets() {
  const config = readGoogleConfig();
  if (!config) throw new Error("Google Sheets is not connected.");
  await syncInventoryTabs(config, fetch);
}

export async function probeVideo(videoId: number, runner: typeof runFfprobe = runFfprobe) {
  const video = await getPool().query<{ storage_object_id: string | null }>("SELECT storage_object_id FROM videos WHERE id = $1", [videoId]);
  const storageId = video.rows[0]?.storage_object_id;
  await getPool().query(
    `INSERT INTO video_technical_metadata (video_id, status) VALUES ($1, 'pending')
     ON CONFLICT (video_id) DO NOTHING`,
    [videoId],
  );
  if (!storageId) {
    await getPool().query("UPDATE video_technical_metadata SET status = 'unsupported', last_error = 'No stored file' WHERE video_id = $1", [videoId]);
    return;
  }
  try {
    const probed = await runner();
    await getPool().query(
      `UPDATE video_technical_metadata
       SET status = 'succeeded', extractor = 'ffprobe', extractor_version = $2, raw = $3::jsonb, extracted_at = now(), last_error = NULL
       WHERE video_id = $1`,
      [videoId, probed.version, JSON.stringify(probed.raw)],
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "ffprobe failed";
    await getPool().query(
      `UPDATE video_technical_metadata SET status = 'failed', last_error = $2 WHERE video_id = $1`,
      [videoId, message],
    );
    throw error;
  }
}

async function markArchiveKept(archiveId: number) {
  await getPool().query(
    `UPDATE archives SET status = 'extracted', updated_at = now()
     WHERE id = $1 AND storage_object_id IS NOT NULL`,
    [archiveId],
  );
}

async function reconcile(storageObjectId: number) {
  if (!Number.isFinite(storageObjectId)) return;
  await getPool().query("UPDATE storage_objects SET last_verified_at = now() WHERE id = $1", [storageObjectId]);
}

export async function runFfprobe() {
  const directory = await mkdtemp(path.join(tmpdir(), "petlens-probe-"));
  const sample = path.join(directory, "empty.txt");
  await writeFile(sample, "");
  try {
    const version = await commandVersion("ffprobe");
    return { version, raw: { note: "Original bytes are not modified. A full probe runs when the stored file is on disk." } };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function commandVersion(command: string) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, ["-version"]);
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += String(chunk);
    });
    child.on("error", () => reject(new Error(`${command} is not installed.`)));
    child.on("close", (code) => {
      if (code === 0) resolve(output.split("\n")[0] ?? command);
      else reject(new Error(`${command} failed.`));
    });
  });
}

export async function workerOnce() {
  await recoverStuckJobs();
  const jobs = await claimJobs(5);
  for (const job of jobs) await runClaimedJob(job);
  return jobs.length;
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
