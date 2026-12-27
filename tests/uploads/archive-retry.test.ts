import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zipSync } from "fflate";
import { readUploadLimits } from "../../src/lib/limits";
import { getPool } from "../../src/server/db/pool";
import { extractStoredArchive, uploadOneFile } from "../../src/server/submissions";
import { entryClientKeys } from "../../src/server/uploads/zip-identity";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("archive retry", () => {
  it("keeps the archive bytes until extraction finishes, then can read them back from object storage", async () => {
    await resetDatabase();
    process.env.PETLENS_LOCAL_STORAGE_ROOT = `/tmp/petlens-archive-retry-${Date.now()}`;
    const created = await sampleSubmission("archive-retry");
    const zipKey = crypto.randomUUID();
    const zip = Buffer.from(zipSync({ "a.mp4": Buffer.from("aaaa-video"), "b.mp4": Buffer.from("bbbb-video") }));
    const keys = entryClientKeys(zipKey, ["a.mp4", "b.mp4"], [
      { name: "a.mp4", clientFileKey: crypto.randomUUID() },
      { name: "b.mp4", clientFileKey: crypto.randomUUID() },
    ]);
    const limits = readUploadLimits();
    const request = () =>
      uploadOneFile({
        limits,
        request: multipart(
          {
            submissionId: created.submissionId,
            uploadToken: created.uploadToken ?? "",
            clientFileKey: zipKey,
            size: String(zip.byteLength),
            entries: JSON.stringify(keys),
          },
          "pack.zip",
          zip,
        ),
      });
    const uploaded = await request();
    assert.equal(uploaded.ok, true, JSON.stringify(uploaded.files));
    const archiveId = await archiveIdFor(created.submissionId);
    await extractStoredArchive(archiveId);
    assert.equal(await archiveStatus(created.submissionId), "extracted");
    const again = await request();
    assert.equal(again.ok, true, JSON.stringify(again.files));
    const linked = await getPool().query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM videos v
       JOIN submissions s ON s.id = v.submission_id
       WHERE s.public_id = $1 AND v.source_archive_id IS NOT NULL`,
      [created.submissionId],
    );
    assert.equal(Number(linked.rows[0]?.count ?? 0) >= 2, true);
  });
});

async function archiveIdFor(submissionId: string) {
  const row = await getPool().query<{ id: string }>(
    `SELECT archives.id::text FROM archives JOIN submissions ON submissions.id = archives.submission_id WHERE submissions.public_id = $1`,
    [submissionId],
  );
  return Number(row.rows[0]?.id);
}

async function archiveStatus(submissionId: string) {
  const row = await getPool().query<{ status: string }>(
    `SELECT archives.status
     FROM archives
     JOIN submissions ON submissions.id = archives.submission_id
     WHERE submissions.public_id = $1`,
    [submissionId],
  );
  return row.rows[0]?.status;
}

function multipart(fields: Record<string, string>, filename: string, file: Buffer) {
  const boundary = "----archiveretry";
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
