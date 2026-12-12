import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { strToU8, zipSync } from "fflate";
import { safeArchivePath } from "../src/lib/archive";
import { sortUploadBytes, videoFileError } from "../src/lib/research-files";

describe("zip uploads", () => {
  it("opens a zip, including a zip inside it, and sorts videos from documents", async () => {
    const inner = zipSync({ "inside.mp4": new Uint8Array([7, 7]) });
    const archive = zipSync({
      "walk.mp4": new Uint8Array([1, 2, 3]),
      "protocol.pdf": strToU8("Study protocol"),
      "notes.txt": strToU8("Trial order"),
      "skip.exe": new Uint8Array([9]),
      "empty.mov": new Uint8Array(),
      "../secret.pdf": strToU8("hidden"),
      "__MACOSX/._walk.mp4": new Uint8Array([1]),
      "session/front.avi": new Uint8Array([4]),
      "more.zip": inner,
    });

    const sorted = await sortUploadBytes([{ name: "dataset.zip", bytes: archive }]);
    const videos = new Map(sorted.videos.map((file) => [file.name, file.error]));
    const documents = sorted.documents.map((file) => file.name).sort();

    assert.equal(videos.get("walk.mp4"), null);
    assert.equal(videos.get("session/front.avi"), null);
    assert.equal(videos.get("inside.mp4"), null);
    assert.equal(videos.get("empty.mov"), "The file is empty.");
    assert.deepEqual(documents, ["notes.txt", "protocol.pdf", "secret.pdf"]);
    assert.equal(sorted.rejected.some((file) => file.name === "skip.exe"), true);
    assert.equal(sorted.rejected.some((file) => file.name.includes("__MACOSX")), false);
    assert.equal(sorted.videos.some((file) => file.name.endsWith(".zip")), false);
    assert.equal(videoFileError("clip.zip", 10)?.includes("MP4"), true);
  });

  it("keeps a loose video and document split without a zip", async () => {
    const sorted = await sortUploadBytes([
      { name: "walk.mp4", bytes: new Uint8Array([1]) },
      { name: "protocol.pdf", bytes: strToU8("protocol") },
    ]);
    assert.deepEqual(sorted.videos.map((file) => file.name), ["walk.mp4"]);
    assert.deepEqual(sorted.documents.map((file) => file.name), ["protocol.pdf"]);
    assert.equal(sorted.rejected.length, 0);
  });

  it("reports a zip that cannot be opened", async () => {
    const sorted = await sortUploadBytes([{ name: "bad.zip", bytes: new Uint8Array([1, 2, 3, 4]) }]);
    assert.equal(sorted.videos.length, 0);
    assert.equal(sorted.rejected[0]?.reason, "The ZIP could not be opened.");
  });

  it("drops parent path segments from zip entries", () => {
    assert.equal(safeArchivePath("../secret.pdf"), "secret.pdf");
    assert.equal(safeArchivePath("__MACOSX/._walk.mp4"), null);
    assert.equal(safeArchivePath("session/front.avi"), "session/front.avi");
  });
});
