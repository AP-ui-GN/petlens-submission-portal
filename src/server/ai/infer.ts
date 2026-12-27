import { spawn } from "node:child_process";
import path from "node:path";
import { readAiSettings } from "@/server/ai/config";
import type { SampledFrame } from "@/server/media/frames";

export type FrameInference = {
  modelId: string;
  modelVersion: string;
  inferenceMethod: string;
  cameraAngle: string;
  cameraAngleConfidence: number;
  gait: string;
  gaitConfidence: number;
  dogVisibility: string;
  dogCount: number;
  quality: string;
  qualityConfidence: number;
  overallConfidence: number;
  confidenceBand: "high" | "medium" | "low";
  reason: string;
  detectorAvailable: boolean;
  frames: Array<{
    timestampMs: number;
    blur: number;
    brightness: number;
    dogCount: number;
    detections: unknown[];
  }>;
};

export async function inferFrames(input: {
  frames: SampledFrame[];
  durationMs: number | null;
  width: number | null;
  height: number | null;
}): Promise<FrameInference> {
  const settings = readAiSettings();
  const script = path.join(process.cwd(), "scripts/ai/infer_frames.py");
  const payload = JSON.stringify(input.frames.map((frame) => ({ path: frame.path, timestampMs: frame.timestampMs })));
  const stdout = await runPython([
    script,
    "--frames",
    payload,
    "--model",
    path.isAbsolute(settings.modelPath) ? settings.modelPath : path.join(process.cwd(), settings.modelPath),
    "--duration-ms",
    String(input.durationMs ?? 0),
    "--width",
    String(input.width ?? 0),
    "--height",
    String(input.height ?? 0),
    "--high",
    String(settings.highConfidence),
    "--medium",
    String(settings.mediumConfidence),
  ]);
  return JSON.parse(stdout) as FrameInference;
}

function runPython(args: string[]) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn("python3", args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr.trim() || "Frame analysis failed. Install requirements-ai.txt and confirm FFmpeg is available."));
    });
  });
}
