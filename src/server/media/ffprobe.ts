import { spawn } from "node:child_process";

export type TechnicalProbe = {
  version: string;
  raw: unknown;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  frameRateNum: number | null;
  frameRateDen: number | null;
  fpsAverage: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  containerFormat: string | null;
  bitRate: number | null;
};

export function parseFfprobe(version: string, raw: unknown): TechnicalProbe {
  const data = isRecord(raw) ? raw : {};
  const format = isRecord(data.format) ? data.format : {};
  const streams = Array.isArray(data.streams) ? data.streams.filter(isRecord) : [];
  const video = streams.find((stream) => stream.codec_type === "video");
  const audio = streams.find((stream) => stream.codec_type === "audio");
  const rate = typeof video?.r_frame_rate === "string" ? video.r_frame_rate.split("/") : [];
  const frameRateNum = finiteNumber(rate[0]);
  const frameRateDen = finiteNumber(rate[1]);
  const durationSeconds = finiteNumber(format.duration);
  return {
    version,
    raw,
    durationMs: durationSeconds == null ? null : Math.round(durationSeconds * 1000),
    width: finiteNumber(video?.width),
    height: finiteNumber(video?.height),
    frameRateNum,
    frameRateDen: frameRateDen != null && frameRateDen > 0 ? frameRateDen : null,
    fpsAverage: frameRateNum != null && frameRateDen != null && frameRateDen > 0 ? Math.round((frameRateNum / frameRateDen) * 1000) / 1000 : null,
    videoCodec: text(video?.codec_name),
    audioCodec: text(audio?.codec_name),
    containerFormat: text(format.format_name),
    bitRate: finiteNumber(format.bit_rate),
  };
}

export async function probeFile(filePath: string): Promise<TechnicalProbe> {
  const version = (await commandOutput("ffprobe", ["-version"])).split("\n")[0] ?? "ffprobe";
  const json = await commandOutput("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", filePath]);
  const raw = JSON.parse(json) as unknown;
  const parsed = parseFfprobe(version, raw);
  if (parsed.width == null || parsed.height == null || parsed.videoCodec == null) {
    throw new Error("ffprobe did not return video metadata.");
  }
  return parsed;
}

function commandOutput(command: string, args: string[]) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args);
    let output = "";
    let error = "";
    child.stdout.on("data", (chunk) => {
      output += String(chunk);
      if (output.length > 1_000_000) child.kill();
    });
    child.stderr.on("data", (chunk) => {
      error += String(chunk);
    });
    child.on("error", () => reject(new Error(`${command} is not installed.`)));
    child.on("close", (code) => {
      if (code === 0) resolve(output);
      else reject(new Error(error.trim() || `${command} failed.`));
    });
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown) {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value : null;
}
