import { spawn } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";

export type SampledFrame = { path: string; timestampMs: number };

export function sampleTimestamps(durationMs: number, count: number) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return [0];
  const stamps: number[] = [];
  const usable = Math.max(durationMs - 40, 0);
  for (let index = 0; index < count; index += 1) {
    const ratio = count === 1 ? 0.5 : index / (count - 1);
    stamps.push(Math.min(usable, Math.round(usable * ratio)));
  }
  return [...new Set(stamps)];
}

export async function extractFrames(videoPath: string, outputDir: string, timestampsMs: number[]) {
  await mkdir(outputDir, { recursive: true });
  const frames: SampledFrame[] = [];
  for (const [index, timestampMs] of timestampsMs.entries()) {
    const output = path.join(outputDir, `frame-${String(index).padStart(2, "0")}.jpg`);
    try {
      await runFfmpeg([
        "-y",
        "-ss",
        (timestampMs / 1000).toFixed(3),
        "-i",
        videoPath,
        "-frames:v",
        "1",
        "-q:v",
        "3",
        output,
      ]);
      await stat(output);
      frames.push({ path: output, timestampMs });
    } catch (error) {
      if (frames.length === 0 && index === timestampsMs.length - 1) throw error;
    }
  }
  if (frames.length === 0) throw new Error("ffmpeg did not extract any frames.");
  return frames;
}

function runFfmpeg(args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || "ffmpeg could not extract a frame."));
    });
  });
}
