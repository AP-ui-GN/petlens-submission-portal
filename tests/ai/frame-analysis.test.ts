import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { extractFrames, sampleTimestamps } from "../../src/server/media/frames";
import { inferFrames } from "../../src/server/ai/infer";
import { probeFile } from "../../src/server/media/ffprobe";

const fixtures = path.join(process.cwd(), "tests/ai/fixtures");

describe("frame-based AI analysis", () => {
  it("samples frames across the clip instead of using only the first frame", () => {
    assert.deepEqual(sampleTimestamps(4000, 5), [0, 990, 1980, 2970, 3960]);
  });

  it("classifies a dark clip from extracted frames, not from the filename", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "petlens-ai-dark-"));
    const video = path.join(fixtures, "dark.mp4");
    const probe = await probeFile(video);
    const frames = await extractFrames(video, directory, sampleTimestamps(probe.durationMs ?? 2000, 4));
    assert.equal(frames.length >= 3, true);
    const inferred = await inferFrames({
      frames,
      durationMs: probe.durationMs,
      width: probe.width,
      height: probe.height,
    });
    assert.equal(inferred.quality === "unusable" || inferred.quality === "limited", true);
    assert.match(inferred.reason, /lighting|short|blur|resolution/i);
    assert.equal(inferred.cameraAngle, "unknown");
  });

  it("detects a dog in actual footage and does not use the filename", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "petlens-ai-dog-"));
    const video = path.join(fixtures, "dog-still.mp4");
    const probe = await probeFile(video);
    const frames = await extractFrames(video, directory, sampleTimestamps(probe.durationMs ?? 3000, 4));
    const inferred = await inferFrames({
      frames,
      durationMs: probe.durationMs,
      width: probe.width,
      height: probe.height,
    });
    assert.equal(inferred.detectorAvailable, true);
    assert.equal(inferred.dogCount >= 1, true);
    assert.notEqual(inferred.dogVisibility, "not_visible");
    const jpeg = await readFile(frames[0]!.path);
    assert.equal(jpeg.subarray(0, 2).equals(Buffer.from([0xff, 0xd8])), true);
  });

  it("marks a heavily blurred clip as a quality problem", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "petlens-ai-blur-"));
    const video = path.join(fixtures, "blur.mp4");
    const probe = await probeFile(video);
    const frames = await extractFrames(video, directory, sampleTimestamps(probe.durationMs ?? 3000, 4));
    const inferred = await inferFrames({
      frames,
      durationMs: probe.durationMs,
      width: probe.width,
      height: probe.height,
    });
    assert.equal(["limited", "unusable"].includes(inferred.quality), true);
  });
});
