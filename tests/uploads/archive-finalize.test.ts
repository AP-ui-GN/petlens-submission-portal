import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zipSync } from "fflate";
import { getPool } from "../../src/server/db/pool";
import { finalizePortalSubmission } from "../../src/server/services/submissions";
import { uploadOneFile } from "../../src/server/submissions";
import { readUploadLimits } from "../../src/lib/limits";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("archive finalization gate", () => {
  it("refuses to finalize while archive extraction is still queued", async () => {
    await resetDatabase();
    process.env.PETLENS_SKIP_DRIVE = "1";
    const created = await sampleSubmission("archive-gate");
    const zip = Buffer.from(zipSync({ "clip.mp4": Buffer.from("aaaa-video") }));
    const uploaded = await uploadOneFile({
      config: null,
      limits: readUploadLimits(),
      request: multipart({
        submissionId: created.submissionId,
        uploadToken: created.uploadToken ?? "",
        clientFileKey: crypto.randomUUID(),
        size: String(zip.byteLength),
      }, "pack.zip", zip),
    });
    assert.equal(uploaded.ok, true);
    const status = await getPool().query<{ status: string }>(
      `SELECT archives.status FROM archives JOIN submissions ON submissions.id = archives.submission_id WHERE submissions.public_id = $1`,
      [created.submissionId],
    );
    assert.equal(status.rows[0]?.status, "uploaded");
    await assert.rejects(
      () => finalizePortalSubmission({
        config: null,
        submissionId: created.submissionId,
        uploadToken: created.uploadToken ?? "",
        failedCount: 0,
        record: {
          fullName: "Ruth Chen",
          email: "r.chen.archive-gate@northbank.edu",
          organizationName: "Northbank",
          fieldOfResearch: "Gait",
          researchDetails: "Side view.",
          notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
        },
      }),
      /Archive extraction is not finished/,
    );
    const intake = await getPool().query<{ intake_status: string }>("SELECT intake_status FROM submissions WHERE public_id = $1", [created.submissionId]);
    assert.notEqual(intake.rows[0]?.intake_status, "finalized");
  });

  it("does not leave a rejected ZIP upload blocking finalization", async () => {
    await resetDatabase();
    process.env.PETLENS_SKIP_DRIVE = "1";
    const created = await sampleSubmission("archive-reject");
    const videoKey = crypto.randomUUID();
    const videoBytes = Buffer.from("ftyp-video-bytes");
    const badZip = Buffer.from("not-a-zip");
    const video = await uploadOneFile({
      config: null,
      limits: readUploadLimits(),
      request: multipart({
        submissionId: created.submissionId,
        uploadToken: created.uploadToken ?? "",
        clientFileKey: videoKey,
        size: String(videoBytes.byteLength),
      }, "clip.mp4", videoBytes),
    });
    assert.equal(video.ok, true);
    const rejected = await uploadOneFile({
      config: null,
      limits: readUploadLimits(),
      request: multipart({
        submissionId: created.submissionId,
        uploadToken: created.uploadToken ?? "",
        clientFileKey: crypto.randomUUID(),
        size: String(badZip.byteLength),
      }, "bad.zip", badZip),
    });
    assert.equal(rejected.ok, false);
    const session = await getPool().query<{ status: string }>(
      `SELECT status FROM upload_sessions u JOIN submissions s ON s.id = u.submission_id
       WHERE s.public_id = $1 AND u.original_filename = 'bad.zip'`,
      [created.submissionId],
    );
    assert.equal(["reserved", "uploading", "finalizing"].includes(session.rows[0]?.status ?? ""), false);
    const saved = await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 1,
      record: {
        fullName: "Ruth Chen",
        email: "r.chen.archive-reject@northbank.edu",
        organizationName: "Northbank",
        fieldOfResearch: "Gait",
        researchDetails: "Side view.",
        notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
      },
    });
    assert.equal(saved.alreadyFinalized, false);
  });
});

function multipart(fields: Record<string, string>, filename: string, file: Buffer) {
  const boundary = "----archivegate";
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
