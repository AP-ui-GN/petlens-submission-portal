import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { zipSync } from "fflate";
import { archiveEntryProblem, compressionProblem } from "../src/lib/archive-path";
import { readZipDirectory } from "../src/lib/zip-directory";
import { defaultUploadLimits, type UploadLimits } from "../src/lib/limits";
import { archiveFlagsProblem, directoryHasPayload, extractArchive } from "../src/server/uploads/extract-zip";

const limits: UploadLimits = { ...defaultUploadLimits, maxArchiveDepth: 3 };

describe("zip inspection", () => {
  it("extracts supported files inside the temp directory and reports an unsafe entry", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "petlens-zip-"));
    try {
      const archive = zipSync({
        "walk.mp4": new Uint8Array([1, 2, 3, 4]),
        "protocol.pdf": new Uint8Array([9, 9, 9]),
        "session/front.avi": new Uint8Array([4]),
        "skip.exe": new Uint8Array([7]),
        "../outside.mp4": new Uint8Array([5, 5]),
        "/tmp/absolute.mp4": new Uint8Array([6]),
      });
      const zipPath = path.join(dir, "dataset.zip");
      const dest = path.join(dir, "extract");
      await writeFile(zipPath, archive);
      const { mkdir } = await import("node:fs/promises");
      await mkdir(dest);
      const results = await extractArchive(zipPath, dest, limits);
      const stored = results.filter((entry) => entry.path);
      assert.equal(stored.length, 3);
      for (const entry of stored) {
        const relative = path.relative(dest, entry.path ?? "");
        assert.equal(relative.startsWith(".."), false);
        assert.equal(Buffer.compare(await readFile(entry.path ?? ""), Buffer.from(entry.name.endsWith("walk.mp4") ? [1, 2, 3, 4] : entry.name.endsWith("pdf") ? [9, 9, 9] : [4])) >= 0, true);
      }
      assert.equal(results.some((entry) => entry.message === "Archive entry tries to leave the submission directory."), true);
      assert.equal(results.some((entry) => entry.message === "Archive entry has an absolute path."), true);
      assert.equal(results.some((entry) => entry.name === "skip.exe" && entry.message?.includes("MP4")), true);
      const names = await readdir(dir, { recursive: true });
      assert.equal(names.some((name) => String(name).includes("outside") || String(name).includes("absolute")), false);
      const listed = readZipDirectory(archive);
      assert.equal(listed.some((entry) => entry.name === "walk.mp4"), true);
      assert.equal(listed.some((entry) => entry.name === "protocol.pdf"), true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("rejects a damaged archive, a fake zip extension, a zip bomb, and too many entries", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "petlens-zip-"));
    try {
      const damaged = path.join(dir, "damaged.zip");
      await writeFile(damaged, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]));
      const damagedResult = await extractArchive(damaged, dir, limits);
      assert.equal(damagedResult[0]?.message, "The archive is damaged.");

      const zeros = new Uint8Array(200_000);
      const bomb = zipSync({ "bomb.mp4": zeros }, { level: 9 });
      const bombPath = path.join(dir, "bomb.zip");
      await writeFile(bombPath, bomb);
      const bombDir = path.join(dir, "bomb");
      await (await import("node:fs/promises")).mkdir(bombDir);
      const bombResult = await extractArchive(bombPath, bombDir, { ...limits, maxCompressionRatio: 20 });
      assert.equal(bombResult[0]?.message, "Archive entry expands too far for its compressed size.");
      assert.equal(await directoryHasPayload(bombDir), false);

      const crowded = zipSync({
        "one.mp4": new Uint8Array([1]),
        "two.mp4": new Uint8Array([2]),
      });
      const crowdedPath = path.join(dir, "crowded.zip");
      await writeFile(crowdedPath, crowded);
      const crowdedDir = path.join(dir, "crowded");
      await (await import("node:fs/promises")).mkdir(crowdedDir);
      const crowdedResult = await extractArchive(crowdedPath, crowdedDir, { ...limits, maxArchiveEntries: 1 });
      assert.equal(crowdedResult[0]?.message, "The archive has too many files.");
      assert.equal(await directoryHasPayload(crowdedDir), false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("opens a zip nested inside a zip", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "petlens-nested-"));
    try {
      const inner = zipSync({ "inside.mp4": new Uint8Array([7, 7]) });
      const outer = zipSync({ "more.zip": inner, "walk.mp4": new Uint8Array([1, 1]) });
      const zipPath = path.join(dir, "outer.zip");
      const dest = path.join(dir, "extract");
      await writeFile(zipPath, outer);
      await (await import("node:fs/promises")).mkdir(dest);
      const results = await extractArchive(zipPath, dest, limits);
      const stored = results.filter((entry) => entry.path).map((entry) => entry.name).sort();
      assert.deepEqual(stored, ["inside.mp4", "walk.mp4"]);
      for (const entry of results.filter((item) => item.path)) {
        assert.equal(path.relative(dest, entry.path ?? "").startsWith(".."), false);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("stops when the archive has more entries than the limit and leaves no payload", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "petlens-entries-"));
    try {
      const archive = zipSync({
        "one.mp4": new Uint8Array([1]),
        "two.mp4": new Uint8Array([2]),
        "three.mp4": new Uint8Array([3]),
        "four.mp4": new Uint8Array([4]),
        "five.mp4": new Uint8Array([5]),
      });
      const zipPath = path.join(dir, "many.zip");
      const dest = path.join(dir, "extract");
      await writeFile(zipPath, archive);
      await (await import("node:fs/promises")).mkdir(dest);
      const results = await extractArchive(zipPath, dest, { ...limits, maxArchiveEntries: 2 });
      assert.equal(results.length, 1);
      assert.equal(results[0]?.message, "The archive has too many files.");
      assert.equal(await directoryHasPayload(dest), false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("counts extracted bytes against the remaining submission allowance, including nested archives", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "petlens-bytes-"));
    try {
      const tooBig = zipSync({ "clip.mp4": new Uint8Array(150) }, { level: 0 });
      const tooBigPath = path.join(dir, "big.zip");
      const tooBigDest = path.join(dir, "big");
      await writeFile(tooBigPath, tooBig);
      await (await import("node:fs/promises")).mkdir(tooBigDest);
      const bigResult = await extractArchive(tooBigPath, tooBigDest, limits, 0, { entries: 0, bytes: 0 }, 100);
      assert.equal(bigResult[0]?.message, "This file would make the submission larger than the upload limit.");
      assert.equal(await directoryHasPayload(tooBigDest), false);

      const inner = zipSync({ "nested.mp4": new Uint8Array(500) }, { level: 9 });
      const outer = zipSync({ "walk.mp4": new Uint8Array(40), "inner.zip": inner }, { level: 0 });
      const outerPath = path.join(dir, "outer.zip");
      const outerDest = path.join(dir, "outer");
      await writeFile(outerPath, outer);
      await (await import("node:fs/promises")).mkdir(outerDest);
      const nestedResult = await extractArchive(outerPath, outerDest, { ...limits, maxArchiveEntries: 4 }, 0, { entries: 0, bytes: 40 }, 250);
      const kept = nestedResult.find((entry) => entry.path);
      const rejected = nestedResult.find((entry) => entry.message);
      assert.equal(kept?.name, "walk.mp4");
      assert.equal((await readFile(kept?.path ?? "")).length, 40);
      assert.equal(rejected?.name, "nested.mp4");
      assert.equal(rejected?.message, "This file would make the submission larger than the upload limit.");
      const names = await readdir(outerDest);
      assert.equal(names.length, 1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("makes nested archives share the remaining entry budget", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "petlens-nested-entries-"));
    try {
      const inner = zipSync({ "a.mp4": new Uint8Array([1]), "b.mp4": new Uint8Array([2]) });
      const outer = zipSync({ "walk.mp4": new Uint8Array([3]), "inner.zip": inner });
      const zipPath = path.join(dir, "outer.zip");
      const dest = path.join(dir, "extract");
      await writeFile(zipPath, outer);
      await (await import("node:fs/promises")).mkdir(dest);
      const results = await extractArchive(zipPath, dest, { ...limits, maxArchiveEntries: 2 });
      assert.equal(results.some((entry) => entry.name === "walk.mp4" && entry.path), true);
      assert.equal(results.some((entry) => entry.name === "inner.zip" && entry.message === "The archive has too many files."), true);
      assert.equal(results.some((entry) => entry.name === "a.mp4" || entry.name === "b.mp4"), false);
      assert.equal((await readdir(dest)).length, 1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("names path, symlink, and encryption problems directly", () => {
    assert.equal(archiveEntryProblem("../secret.mp4"), "Archive entry tries to leave the submission directory.");
    assert.equal(archiveEntryProblem("/etc/passwd.mp4"), "Archive entry has an absolute path.");
    assert.equal(archiveEntryProblem("session/front.avi"), null);
    assert.equal(compressionProblem(10, 5000, 100), "Archive entry expands too far for its compressed size.");
    assert.equal(compressionProblem(100, 100, 100), null);
    assert.equal(archiveFlagsProblem({ encrypted: true, unixMode: 0 }), "Archive entry is encrypted.");
    assert.equal(archiveFlagsProblem({ encrypted: false, unixMode: 0o120000 }), "Archive entry is a symbolic link.");
  });
});
