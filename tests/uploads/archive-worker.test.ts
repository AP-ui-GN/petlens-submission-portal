import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zipSync } from "fflate";
import { readUploadLimits } from "../../src/lib/limits";
import { getPool } from "../../src/server/db/pool";
import { claimJobs, recoverStuckJobs } from "../../src/server/jobs/queue";
import { workerOnce } from "../../src/server/jobs/handlers";
import { finalizePortalSubmission } from "../../src/server/services/submissions";
import { extractStoredArchive, uploadOneFile } from "../../src/server/submissions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

const record = {
  fullName: "Ruth Chen",
  email: "r.chen.archive-worker@northbank.edu",
  organizationName: "Northbank",
  fieldOfResearch: "Gait",
  researchDetails: "Side view.",
  notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
};

describe("archive worker recovery", () => {
  it("queues extraction, survives an expired lease, and extracts once", async () => {
    await resetDatabase();
    process.env.PETLENS_SKIP_DRIVE = "1";
    const created = await sampleSubmission("archive-worker");
    const zipKey = crypto.randomUUID();
    const entryKey = crypto.randomUUID();
    const zip = Buffer.from(zipSync({ "clip.mp4": Buffer.from("aaaa-video") }));
    const uploaded = await uploadOneFile({
      config: null,
      limits: readUploadLimits(),
      request: multipart({
        submissionId: created.submissionId,
        uploadToken: created.uploadToken ?? "",
        clientFileKey: zipKey,
        size: String(zip.byteLength),
        entries: JSON.stringify([{ name: "clip.mp4", clientFileKey: entryKey }]),
      }, "pack.zip", zip),
    });
    assert.equal(uploaded.ok, true);
    const queued = await getPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM jobs WHERE kind = 'archive.extract' AND status = 'queued'");
    assert.equal(queued.rows[0]?.count, 1);
    const claimed = await claimJobs(1, "crashed-worker");
    assert.equal(claimed.length, 1);
    await getPool().query("UPDATE archives SET status = 'inspecting' WHERE client_file_key = $1", [zipKey]);
    await getPool().query("UPDATE jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1", [claimed[0]?.id]);
    await recoverStuckJobs();
    const ran = await workerOnce();
    assert.equal(ran >= 1, true);
    const archive = await archiveState(created.submissionId);
    assert.equal(archive.status, "extracted");
    const videos = await getPool().query<{ count: number; key: string }>(
      "SELECT COUNT(*)::int AS count, MIN(client_file_key) AS key FROM videos",
    );
    assert.equal(videos.rows[0]?.count, 1);
    assert.equal(videos.rows[0]?.key, entryKey);
    await extractStoredArchive(archive.id);
    const again = await getPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM videos");
    assert.equal(again.rows[0]?.count, 1);
    await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 0,
      record,
    });
    const intake = await getPool().query<{ intake_status: string }>("SELECT intake_status FROM submissions WHERE public_id = $1", [created.submissionId]);
    assert.equal(intake.rows[0]?.intake_status, "finalized");
  });

  it("lets only one worker claim the extraction job", async () => {
    await resetDatabase();
    await getPool().query("INSERT INTO jobs (kind, payload) VALUES ('archive.extract', '{\"archiveId\":1}')");
    const [first, second] = await Promise.all([claimJobs(1, "worker-a"), claimJobs(1, "worker-b")]);
    assert.equal(first.length + second.length, 1);
  });

  it("stores a nested archive video and refuses an entry that reuses the archive id", async () => {
    await resetDatabase();
    process.env.PETLENS_SKIP_DRIVE = "1";
    const created = await sampleSubmission("archive-nested");
    const zipKey = crypto.randomUUID();
    const entryKey = crypto.randomUUID();
    const zip = Buffer.from(zipSync({ "nested.mp4": Buffer.from("ftyp-nested-video") }));
    const uploaded = await uploadOneFile({
      config: null,
      limits: readUploadLimits(),
      request: multipart({
        submissionId: created.submissionId,
        uploadToken: created.uploadToken ?? "",
        clientFileKey: zipKey,
        size: String(zip.byteLength),
        entries: JSON.stringify([{ name: "nested.mp4", clientFileKey: entryKey }]),
      }, "trials.zip", zip),
    });
    assert.equal(uploaded.ok, true);
    await workerOnce();
    const stored = await getPool().query<{ original_filename: string; status: string }>(
      `SELECT so.original_filename, archives.status
       FROM videos v
       JOIN storage_objects so ON so.id = v.storage_object_id
       JOIN archives ON archives.id = v.source_archive_id
       WHERE v.client_file_key = $1`,
      [entryKey],
    );
    assert.equal(stored.rows[0]?.original_filename, "nested.mp4");
    assert.equal(stored.rows[0]?.status, "extracted");

    await resetDatabase();
    const collided = await sampleSubmission("archive-collision");
    const sharedKey = crypto.randomUUID();
    const collisionZip = Buffer.from(zipSync({ "nested.mp4": Buffer.from("ftyp-nested-video") }));
    const collisionUpload = await uploadOneFile({
      config: null,
      limits: readUploadLimits(),
      request: multipart({
        submissionId: collided.submissionId,
        uploadToken: collided.uploadToken ?? "",
        clientFileKey: sharedKey,
        size: String(collisionZip.byteLength),
        entries: JSON.stringify([{ name: "nested.mp4", clientFileKey: sharedKey }]),
      }, "trials.zip", collisionZip),
    });
    assert.equal(collisionUpload.ok, true);
    await workerOnce();
    const archive = await getPool().query<{ status: string }>(
      "SELECT status FROM archives WHERE client_file_key = $1",
      [sharedKey],
    );
    assert.equal(archive.rows[0]?.status, "failed");
    const missing = await getPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM videos");
    assert.equal(missing.rows[0]?.count, 0);
  });

  it("does not mark a corrupted archive extracted and keeps finalization blocked", async () => {
    await resetDatabase();
    process.env.PETLENS_SKIP_DRIVE = "1";
    const created = await sampleSubmission("archive-corrupt");
    const zipKey = crypto.randomUUID();
    const damaged = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("not-a-zip")]);
    const uploaded = await uploadOneFile({
      config: null,
      limits: readUploadLimits(),
      request: multipart({
        submissionId: created.submissionId,
        uploadToken: created.uploadToken ?? "",
        clientFileKey: zipKey,
        size: String(damaged.byteLength),
      }, "broken.zip", damaged),
    });
    assert.equal(uploaded.ok, true);
    await workerOnce();
    const archive = await archiveState(created.submissionId);
    assert.equal(archive.status, "failed");
    const job = await getPool().query<{ status: string }>("SELECT status FROM jobs WHERE kind = 'archive.extract'");
    assert.equal(job.rows[0]?.status === "queued" || job.rows[0]?.status === "failed", true);
    await assert.rejects(
      () => finalizePortalSubmission({
        config: null,
        submissionId: created.submissionId,
        uploadToken: created.uploadToken ?? "",
        failedCount: 0,
        record,
      }),
      /Archive extraction is not finished/,
    );
  });

  it("does not leave a fake zip stored as an unfinished archive", async () => {
    await resetDatabase();
    process.env.PETLENS_SKIP_DRIVE = "1";
    const created = await sampleSubmission("archive-fake");
    const fake = Buffer.from("this is not a zip");
    const uploaded = await uploadOneFile({
      config: null,
      limits: readUploadLimits(),
      request: multipart({
        submissionId: created.submissionId,
        uploadToken: created.uploadToken ?? "",
        clientFileKey: crypto.randomUUID(),
        size: String(fake.byteLength),
      }, "fake.zip", fake),
    });
    assert.equal(uploaded.ok, false);
    const archives = await getPool().query<{ status: string }>(
      `SELECT archives.status FROM archives JOIN submissions ON submissions.id = archives.submission_id WHERE submissions.public_id = $1`,
      [created.submissionId],
    );
    assert.equal(archives.rows.every((row) => row.status === "rejected"), true);
  });
});

async function archiveState(submissionId: string) {
  const row = await getPool().query<{ id: number; status: string }>(
    `SELECT archives.id, archives.status FROM archives JOIN submissions ON submissions.id = archives.submission_id WHERE submissions.public_id = $1`,
    [submissionId],
  );
  return { id: Number(row.rows[0]?.id), status: row.rows[0]?.status ?? "" };
}

function multipart(fields: Record<string, string>, filename: string, file: Buffer) {
  const boundary = "----archiveworker";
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
