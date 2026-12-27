import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zipSync } from "fflate";
import { readUploadLimits } from "../../src/lib/limits";
import { applyUploadResult } from "../../src/lib/upload-session";
import { getPool } from "../../src/server/db/pool";
import { workerOnce } from "../../src/server/jobs/handlers";
import { listUploads, publicUpload } from "../../src/server/uploads/sessions";
import { uploadOneFile } from "../../src/server/submissions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("unpreviewed archive extraction", () => {
  it("extracts a zip uploaded without a browser entry plan and keeps member ids", async () => {
    await resetDatabase();
    process.env.PETLENS_SKIP_DRIVE = "1";
    const created = await sampleSubmission("archive-unpreviewed");
    const zipKey = crypto.randomUUID();
    const zip = Buffer.from(zipSync({ "nested/walk.mp4": Buffer.from("aaaa-video") }));
    const uploaded = await uploadOneFile({
      config: null,
      limits: readUploadLimits(),
      request: multipart({
        submissionId: created.submissionId,
        uploadToken: created.uploadToken ?? "",
        clientFileKey: zipKey,
        size: String(zip.byteLength),
        entries: JSON.stringify([{ name: "batch.zip", clientFileKey: zipKey }]),
      }, "batch.zip", zip),
    });
    assert.equal(uploaded.ok, true);
    await workerOnce();
    const archive = await getPool().query<{ status: string }>(
      `SELECT archives.status FROM archives JOIN submissions ON submissions.id = archives.submission_id WHERE submissions.public_id = $1`,
      [created.submissionId],
    );
    assert.equal(archive.rows[0]?.status, "extracted");
    const uploads = (await listUploads(created.submissionId)).map(publicUpload);
    const member = uploads.find((upload) => upload.sourceArchiveKey === zipKey && upload.category === "video");
    assert.equal(Boolean(member?.complete && member.fileId && member.clientFileKey !== zipKey), true);
    const replaced = applyUploadResult(
      [{
        key: "zip",
        name: "batch.zip",
        sourceKey: "zip",
        sourceName: "batch.zip",
        status: "uploading",
        error: null,
        clientFileKey: zipKey,
        kind: "video" as const,
      }],
      "zip",
      [{ name: member?.name ?? "walk.mp4", ok: true, fileId: member?.fileId ?? "file", kind: "video", clientFileKey: member?.clientFileKey }],
    );
    assert.equal(replaced[0]?.name, member?.name);
    assert.equal(replaced[0]?.clientFileKey, member?.clientFileKey);
  });
});

function multipart(fields: Record<string, string>, filename: string, file: Buffer) {
  const boundary = "----archiveunpreviewed";
  const chunks: Uint8Array[] = [
    Buffer.from(Object.entries(fields).map(([key, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`).join("")),
  ];
  chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`));
  chunks.push(new Uint8Array(file));
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return new Request("http://localhost/api/submissions", {
    method: "POST",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    body: Buffer.concat(chunks),
  });
}
