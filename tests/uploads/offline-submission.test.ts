import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zipSync } from "fflate";
import { readUploadLimits } from "../../src/lib/limits";
import { getPool } from "../../src/server/db/pool";
import { workerOnce } from "../../src/server/jobs/handlers";
import { finalizePortalSubmission } from "../../src/server/services/submissions";
import { updateDocumentMetadata, updateVideoMetadata } from "../../src/server/services/identity";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { uploadOneFile } from "../../src/server/submissions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("offline institutional simulation", () => {
  it("keeps dogs, recordings, a document, and a zip connected without inventing consent", async () => {
    await resetDatabase();
    process.env.PETLENS_SKIP_DRIVE = "1";
    const created = await sampleSubmission("offline-sim");
    const walk = crypto.randomUUID();
    const trot = crypto.randomUUID();
    const note = crypto.randomUUID();
    for (const [key, name, category] of [
      [walk, "walk.mp4", "video"],
      [trot, "trot.mp4", "video"],
      [note, "note.pdf", "document"],
    ] as const) {
      const session = await reserveUpload({
        submissionId: created.submissionId,
        clientFileKey: key,
        name,
        relativePath: name,
        category,
        size: 4,
        mimeType: category === "document" ? "application/pdf" : "video/mp4",
        maxSubmissionBytes: 10000,
      });
      await recordChunk(session.id, 4, `local-${session.id}`);
    }
    const submission = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [created.submissionId]);
    const submissionId = Number(submission.rows[0]?.id);
    await updateVideoMetadata(submissionId, walk, { cameraAngleStatus: "unknown", gaitTypeStatus: "not_provided", recordedOnStatus: "unknown" });
    await updateVideoMetadata(submissionId, trot, { cameraAngleStatus: "not_provided", gaitTypeStatus: "unknown" });
    await updateDocumentMetadata(submissionId, note, { description: "Synthetic clinic note" });
    const zipKey = crypto.randomUUID();
    const zipEntry = crypto.randomUUID();
    const zip = Buffer.from(zipSync({ "zip-walk.mp4": Buffer.from("zip-video") }));
    const uploaded = await uploadOneFile({
      config: null,
      limits: readUploadLimits(),
      request: multipart({
        submissionId: created.submissionId,
        uploadToken: created.uploadToken ?? "",
        clientFileKey: zipKey,
        size: String(zip.byteLength),
        entries: JSON.stringify([{ name: "zip-walk.mp4", clientFileKey: zipEntry }]),
      }, "batch.zip", zip),
    });
    assert.equal(uploaded.ok, true);
    await workerOnce();
    const dogA = crypto.randomUUID();
    const dogB = crypto.randomUUID();
    await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 0,
      record: {
        fullName: "Ruth Chen",
        email: "r.chen.offline-sim@northbank.edu",
        organizationName: "Northbank",
        fieldOfResearch: "Gait",
        researchDetails: "Synthetic institutional simulation.",
        notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
      },
      dogs: [
        { clientRef: dogA, label: "Maple", breedReportedStatus: "unknown", files: [walk, zipEntry] },
        { clientRef: dogB, label: "Oak", breedReported: "Mix", breedReportedStatus: "provided", files: [trot] },
      ],
    });
    const links = await getPool().query<{ label: string; videos: string }>(
      `SELECT de.researcher_label AS label, string_agg(v.client_file_key, ',' ORDER BY v.client_file_key) AS videos
       FROM dog_entries de JOIN videos v ON v.dog_entry_id = de.id
       GROUP BY de.researcher_label ORDER BY de.researcher_label`,
    );
    assert.equal(links.rows.length, 2);
    assert.equal(links.rows.find((row) => row.label === "Maple")?.videos?.includes(walk), true);
    assert.equal(links.rows.find((row) => row.label === "Maple")?.videos?.includes(zipEntry), true);
    assert.equal(links.rows.find((row) => row.label === "Oak")?.videos, trot);
    const permissions = await getPool().query<{ status: string }>("SELECT status FROM submission_permission_answers");
    assert.equal(permissions.rows.length, 5);
    assert.equal(permissions.rows.every((row) => row.status === "not_provided"), true);
    const document = await getPool().query<{ description: string }>("SELECT description FROM documents WHERE client_file_key = $1", [note]);
    assert.equal(document.rows[0]?.description, "Synthetic clinic note");
  });
});

function multipart(fields: Record<string, string>, filename: string, file: Buffer) {
  const boundary = "----offlinesim";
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
