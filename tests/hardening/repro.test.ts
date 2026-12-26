import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { applyDogPlan } from "../../src/server/services/identity";
import { authorizeSubmission, createResearchSubmission, finalizePortalSubmission } from "../../src/server/services/submissions";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { consentProof, resetDatabase, sampleSubmission } from "../helpers/db";

const record = {
  fullName: "Ruth Chen",
  email: "r.chen.harden@northbank.edu",
  organizationName: "Northbank",
  fieldOfResearch: "Gait",
  researchDetails: "Side view.",
  notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
};

async function storeVideo(submissionId: string, name: string) {
  const key = crypto.randomUUID();
  const session = await reserveUpload({
    submissionId,
    clientFileKey: key,
    name,
    relativePath: name,
    category: "video",
    size: 4,
    mimeType: "video/mp4",
    maxSubmissionBytes: 10_000,
  });
  await recordChunk(session.id, 4, `drive-${key}`);
  return key;
}

describe("hardening reproductions", () => {
  it("keeps the researcher name recorded on an earlier submission", async () => {
    await resetDatabase();
    const proof = await consentProof();
    const first = await createResearchSubmission({
      ...record,
      email: "same.person@northbank.edu",
      fullName: "Ruth Chen",
      idempotencyKey: crypto.randomUUID(),
      ...proof,
    });
    await storeVideo(first.submissionId, "first.mp4");
    await finalizePortalSubmission({
      config: null,
      submissionId: first.submissionId,
      uploadToken: first.uploadToken ?? "",
      failedCount: 0,
      record: { ...record, email: "same.person@northbank.edu", fullName: "Ruth Chen" },
    });
    const second = await createResearchSubmission({
      ...record,
      email: "same.person@northbank.edu",
      fullName: "Ruth Chen-Alvarez",
      idempotencyKey: crypto.randomUUID(),
      ...proof,
    });
    await storeVideo(second.submissionId, "second.mp4");
    await finalizePortalSubmission({
      config: null,
      submissionId: second.submissionId,
      uploadToken: second.uploadToken ?? "",
      failedCount: 0,
      record: { ...record, email: "same.person@northbank.edu", fullName: "Ruth Chen-Alvarez" },
    });

    const names = await getPool().query<{ full_name: string }>(
      `SELECT r.full_name FROM submissions s JOIN researchers r ON r.id = s.researcher_id WHERE s.public_id = $1`,
      [first.submissionId],
    );
    assert.equal(names.rows[0]?.full_name, "Ruth Chen");
  });

  it("returns a usable upload token when the same create request is repeated", async () => {
    await resetDatabase();
    const proof = await consentProof();
    const key = crypto.randomUUID();
    const input = { ...record, email: "retry.create@northbank.edu", idempotencyKey: key, ...proof };
    const first = await createResearchSubmission(input);
    assert.equal(typeof first.uploadToken, "string");
    const repeated = await createResearchSubmission(input);
    assert.equal(repeated.submissionId, first.submissionId);
    assert.equal(repeated.alreadyExisted, true);
    assert.equal(typeof repeated.uploadToken, "string");
    assert.ok(repeated.uploadToken);
    assert.equal(await authorizeSubmission(first.submissionId, first.uploadToken ?? ""), null);
    assert.ok(await authorizeSubmission(repeated.submissionId, repeated.uploadToken ?? ""));
    const stranger = await createResearchSubmission({ ...input, email: "other.person@northbank.edu" });
    assert.equal(stranger.uploadToken, null);
    const count = await getPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM submissions");
    assert.equal(count.rows[0]?.count, 1);
  });

  it("refuses finalization while another upload is still in progress", async () => {
    await resetDatabase();
    const created = await sampleSubmission("harden-finalize");
    await storeVideo(created.submissionId, "done.mp4");
    await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "still-going.mp4",
      relativePath: "still-going.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 10_000,
    });
    await assert.rejects(
      () =>
        finalizePortalSubmission({
          config: null,
          submissionId: created.submissionId,
          uploadToken: created.uploadToken ?? "",
          failedCount: 0,
          record: { ...record, email: "r.chen.harden-finalize@northbank.edu" },
        }),
      /still|progress|finished|uploading/i,
    );
    const status = await getPool().query<{ intake_status: string }>("SELECT intake_status FROM submissions WHERE public_id = $1", [
      created.submissionId,
    ]);
    assert.notEqual(status.rows[0]?.intake_status, "finalized");
    const partial = await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 1,
      record: { ...record, email: "r.chen.harden-finalize@northbank.edu" },
    });
    assert.equal(partial.partial, true);
    const closed = await getPool().query<{ status: string }>(
      "SELECT status FROM upload_sessions WHERE original_filename = 'still-going.mp4'",
    );
    assert.equal(closed.rows[0]?.status, "aborted");
    assert.equal(partial.videoCount, 1);
  });

  it("does not count or mirror a video that was reserved and never stored", async () => {
    await resetDatabase();
    const created = await sampleSubmission("harden-pending");
    await storeVideo(created.submissionId, "saved.mp4");
    await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "never-stored.mp4",
      relativePath: "never-stored.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 10_000,
    });
    const saved = await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 1,
      record: { ...record, email: "r.chen.harden-pending@northbank.edu" },
    });
    assert.equal(saved.videoCount, 1);
    const stored = await getPool().query<{ original_filename: string }>(
      `SELECT so.original_filename
       FROM videos v JOIN storage_objects so ON so.id = v.storage_object_id
       WHERE v.submission_id = (SELECT id FROM submissions WHERE public_id = $1) AND so.status IN ('stored', 'verified')`,
      [created.submissionId],
    );
    assert.equal(stored.rows.some((row) => row.original_filename === "never-stored.mp4"), false);
    assert.equal(stored.rows.some((row) => row.original_filename === "saved.mp4"), true);
  });

  it("does not merge dogs that only share a label", async () => {
    await resetDatabase();
    const first = await sampleSubmission("harden-dog-a");
    const second = await sampleSubmission("harden-dog-b");
    const firstKey = await storeVideo(first.submissionId, "same-name.mp4");
    const secondKey = await storeVideo(second.submissionId, "same-name.mp4");
    const firstId = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [first.submissionId]);
    const secondId = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [second.submissionId]);
    await applyDogPlan(Number(firstId.rows[0]?.id), [{ clientRef: crypto.randomUUID(), label: "Maple", files: [firstKey] }]);
    await applyDogPlan(Number(secondId.rows[0]?.id), [{ clientRef: crypto.randomUUID(), label: "Maple", files: [secondKey] }]);
    const dogs = await getPool().query<{ public_id: string; submission_id: string }>(
      `SELECT dogs.public_id, dog_entries.submission_id::text
       FROM dog_entries JOIN dogs ON dogs.id = dog_entries.dog_id
       ORDER BY dog_entries.id`,
    );
    assert.equal(dogs.rows.length, 2);
    assert.notEqual(dogs.rows[0]?.public_id, dogs.rows[1]?.public_id);
  });

});
