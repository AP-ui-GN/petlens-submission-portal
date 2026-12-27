import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extractFrames, sampleTimestamps } from "../../src/server/media/frames";
import { inferFrames } from "../../src/server/ai/infer";
import { probeFile } from "../../src/server/media/ffprobe";

describe("AI JSON serialization", () => {
  it("converts nested NumPy values and rejects non-finite numbers", () => {
    const result = spawnSync("python3", [path.join(process.cwd(), "tests/ai/test_json_safe.py")], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /json_safe regression tests passed/);
  });

  it("emits standard JSON numbers for dog detections", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "petlens-ai-json-"));
    const video = path.join(process.cwd(), "tests/ai/fixtures/dog-still.mp4");
    const probe = await probeFile(video);
    const frames = await extractFrames(video, directory, sampleTimestamps(probe.durationMs ?? 3000, 4));
    const inferred = await inferFrames({
      frames,
      durationMs: probe.durationMs,
      width: probe.width,
      height: probe.height,
    });
    const encoded = JSON.stringify(inferred);
    const decoded = JSON.parse(encoded) as typeof inferred;
    assert.equal(decoded.dogCount >= 1, true);
    const detection = decoded.frames.flatMap((frame) => frame.detections)[0] as { confidence?: unknown; box?: unknown };
    assert.equal(typeof detection?.confidence, "number");
    assert.equal(Array.isArray(detection?.box), true);
    for (const value of detection?.box as unknown[]) assert.equal(typeof value, "number");
  });
});
