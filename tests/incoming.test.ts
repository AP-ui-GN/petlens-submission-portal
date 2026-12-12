import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { receiveSingleFile } from "../src/server/uploads/incoming";
import { withTempDir } from "../src/server/uploads/temp";

describe("streaming uploads", () => {
  it("writes one multipart file to disk in chunks and deletes the temp directory afterwards", async () => {
    const payload = Buffer.from("video-bytes-".repeat(1000));
    const boundary = "petlens-boundary";
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="submissionId"\r\n\r\nSUB-AABBCCDDEEFF\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="walk.mp4"\r\nContent-Type: video/mp4\r\n\r\n`),
      payload,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    let seenPath = "";
    await withTempDir(async (directory) => {
      const request = new Request("http://localhost/api/submissions", {
        method: "POST",
        headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
        body: chunked(body, 64),
        duplex: "half",
      } as RequestInit);
      const received = await receiveSingleFile(request, directory, 1024 * 1024);
      assert.equal(received.fields.submissionId, "SUB-AABBCCDDEEFF");
      assert.equal(received.file?.name, "walk.mp4");
      assert.equal("bytes" in (received.file ?? {}), false);
      assert.equal(received.file?.truncated, false);
      seenPath = received.file?.path ?? "";
      assert.equal(Buffer.compare(await readFile(seenPath), payload), 0);
      assert.equal(path.dirname(seenPath), directory);
    });
    await assert.rejects(readFile(seenPath));
  });

  it("removes the temp directory when processing fails", async () => {
    const parent = await mkdtemp(path.join(tmpdir(), "petlens-parent-"));
    let created = "";
    await assert.rejects(
      withTempDir(async (directory) => {
        created = directory;
        assert.equal(path.dirname(directory), path.dirname(parent) || tmpdir());
        throw new Error("upload failed");
      }),
    );
    await assert.rejects(readdir(created));
  });
});

function chunked(buffer: Buffer, size: number) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < buffer.length; offset += size) {
        controller.enqueue(buffer.subarray(offset, offset + size));
      }
      controller.close();
    },
  });
}
