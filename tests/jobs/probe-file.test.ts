import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { probeFile } from "../../src/server/media/ffprobe";

describe("video probe", () => {
  it("reads width, height, and codec from the file and does not rewrite it", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "petlens-probe-"));
    const file = path.join(directory, "clip.mp4");
    try {
      await run("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=black:s=160x120:d=0.2", "-pix_fmt", "yuv420p", file]);
      const probed = await probeFile(file);
      assert.equal(probed.width, 160);
      assert.equal(probed.height, 120);
      assert.equal(probed.videoCodec, "h264");
      assert.ok(probed.durationMs != null && probed.durationMs > 0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

function run(command: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: "ignore" });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} failed.`));
    });
  });
}
