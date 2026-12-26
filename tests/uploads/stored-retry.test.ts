import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readUploadLimits } from "../../src/lib/limits";
import { uploadOneFile } from "../../src/server/submissions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("stored file retry", () => {
  it("does not store a second object after the file is already stored", async () => {
    await resetDatabase();
    process.env.PETLENS_LOCAL_STORAGE_ROOT = `/tmp/petlens-retry-${Date.now()}`;
    const created = await sampleSubmission("retry-stored");
    const key = crypto.randomUUID();
    const file = Buffer.from("clip-bytes");
    const limits = readUploadLimits();
    const first = await uploadOneFile({
      limits,
      request: multipart({ submissionId: created.submissionId, uploadToken: created.uploadToken ?? "", clientFileKey: key, size: String(file.byteLength) }, "clip.mp4", file),
    });
    const second = await uploadOneFile({
      limits,
      request: multipart({ submissionId: created.submissionId, uploadToken: created.uploadToken ?? "", clientFileKey: key, size: String(file.byteLength) }, "clip.mp4", file),
    });
    assert.equal(first.ok, true, JSON.stringify(first.files));
    assert.equal(second.ok, true, JSON.stringify(second.files));
    assert.equal(first.files[0]?.fileId, second.files[0]?.fileId);
    await assert.rejects(
      () =>
        uploadOneFile({
          limits,
          request: multipart(
            { submissionId: created.submissionId, uploadToken: created.uploadToken ?? "", clientFileKey: key, size: String(file.byteLength) },
            "clip.mp4",
            Buffer.from("other-byte"),
          ),
        }),
      /different bytes/,
    );
  });
});

function multipart(fields: Record<string, string>, filename: string, file: Buffer) {
  const boundary = "----storedretry";
  const chunks: Uint8Array[] = [Buffer.from(Object.entries(fields).map(([key, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`).join(""))];
  chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`));
  chunks.push(new Uint8Array(file));
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return new Request("http://localhost/api/submissions", {
    method: "POST",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}`, origin: "http://localhost", host: "localhost" },
    body: Buffer.concat(chunks),
  });
}
