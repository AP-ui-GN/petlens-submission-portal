import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { markForRetry, runUploadQueue, type QueueItem } from "../src/lib/upload-session";

function item(key: string, status: QueueItem["status"], extra: Partial<QueueItem> = {}): QueueItem {
  return { key, name: `${key}.mp4`, sourceKey: key, status, error: status === "failed" ? "previous error" : null, ...extra };
}

describe("independent uploads", () => {
  it("keeps going after one file fails and does not upload a file that already succeeded", async () => {
    const calls: string[] = [];
    const next = await runUploadQueue(
      [item("a", "waiting"), item("b", "waiting"), item("c", "uploaded", { driveFileId: "c1" })],
      1,
      async (sourceKey) => {
        calls.push(sourceKey);
        if (sourceKey === "a") throw new Error("Drive did not store a.mp4.");
        return [{ name: "b.mp4", ok: true, fileId: "b1" }];
      },
    );
    assert.deepEqual(calls, ["a", "b"]);
    assert.equal(next.find((entry) => entry.key === "a")?.status, "failed");
    assert.equal(next.find((entry) => entry.key === "a")?.error, "Drive did not store a.mp4.");
    assert.equal(next.find((entry) => entry.key === "b")?.status, "uploaded");
    assert.equal(next.find((entry) => entry.key === "b")?.driveFileId, "b1");
    assert.equal(next.find((entry) => entry.key === "c")?.driveFileId, "c1");
    assert.equal(next.length, 3);
  });

  it("retries the failed file without removing it and reports a second failure", async () => {
    const failed = [item("a", "failed"), item("b", "uploaded", { driveFileId: "b1" })];
    const waiting = markForRetry(failed, "a");
    assert.equal(waiting.length, 2);
    assert.equal(waiting[0]?.status, "waiting");
    assert.equal(waiting[0]?.name, "a.mp4");
    const calls: string[] = [];
    const next = await runUploadQueue(waiting, 1, async (sourceKey) => {
      calls.push(sourceKey);
      return [{ name: "a.mp4", ok: false, message: "Drive did not store a.mp4." }];
    }, undefined, ["a"]);
    assert.deepEqual(calls, ["a"]);
    assert.equal(next.length, 2);
    assert.equal(next[0]?.status, "failed");
    assert.equal(next[0]?.error, "Drive did not store a.mp4.");
    assert.equal(next[1]?.status, "uploaded");
    assert.equal(next[1]?.driveFileId, "b1");
  });
});
