import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getMigratePool, getPool } from "../../src/server/db/pool";
import { createResearchSubmission, finalizePortalSubmission } from "../../src/server/services/submissions";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { consentProof, resetDatabase, sampleSubmission } from "../helpers/db";

const record = {
  fullName: "Ruth Chen",
  email: "r.chen@northbank.edu",
  organizationName: "Northbank",
  fieldOfResearch: "Gait",
  researchDetails: "Side-view trot trials.",
  notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
};

describe("submission foundation", () => {
  it("returns the same submission for the same idempotency key and records consent once", async () => {
    await resetDatabase();
    const idempotencyKey = crypto.randomUUID();
    const proof = await consentProof();
    const first = await createResearchSubmission({ ...record, idempotencyKey, ...proof });
    const second = await createResearchSubmission({ ...record, idempotencyKey, ...proof });
    assert.match(first.submissionId, /^PL-\d{4}-\d{4,}$/);
    assert.equal(second.submissionId, first.submissionId);
    assert.equal(typeof first.uploadToken, "string");
    assert.equal(typeof second.uploadToken, "string");
    assert.notEqual(second.uploadToken, first.uploadToken);
    const consents = await getPool().query("SELECT accepted_at FROM consent_records");
    assert.equal(consents.rowCount, 1);
    assert.ok(consents.rows[0]?.accepted_at);
    await assert.rejects(
      () => getMigratePool().query("UPDATE consent_records SET accepted_name = 'Other'"),
      /immutable/,
    );
  });

  it("rejects create when consent is missing", async () => {
    await resetDatabase();
    await assert.rejects(
      () =>
        createResearchSubmission({
          ...record,
          idempotencyKey: crypto.randomUUID(),
          consentVersionId: 999999,
          consentAccepted: true,
          consentBodySha256: "a".repeat(64),
        }),
      /Consent is required/,
    );
  });

  it("keeps two files that share a name and finalizes only once", async () => {
    await resetDatabase();
    process.env.PETLENS_SKIP_DRIVE = "1";
    const created = await sampleSubmission("same-name");
    assert.ok(created.uploadToken);
    const first = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "IMG_0001.mp4",
      relativePath: "IMG_0001.mp4",
      category: "video",
      size: 10,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    const second = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "IMG_0001.mp4",
      relativePath: "IMG_0001.mp4",
      category: "video",
      size: 10,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    await recordChunk(first.id, 10, "drive-file-1");
    await recordChunk(second.id, 10, "drive-file-2");
    assert.notEqual(first.storedName, second.storedName);
    assert.match(first.storedName ?? "", /^VID-/);
    assert.match(second.storedName ?? "", /^VID-/);
    const finalized = await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken,
      failedCount: 0,
      record: { ...record, email: "r.chen.same-name@northbank.edu" },
    });
    const again = await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken,
      failedCount: 0,
      record: { ...record, email: "r.chen.same-name@northbank.edu" },
    });
    assert.equal(finalized.alreadyFinalized, false);
    assert.equal(again.alreadyFinalized, true);
    assert.equal(again.syncPending, false);
  });

  it("does not reuse a dog id after a rolled-back insert", async () => {
    await resetDatabase();
    const client = await getPool().connect();
    try {
      await client.query("BEGIN");
      const inserted = await client.query<{ public_id: string }>("INSERT INTO dogs DEFAULT VALUES RETURNING public_id");
      const skipped = inserted.rows[0]?.public_id;
      await client.query("ROLLBACK");
      const kept = await getPool().query<{ public_id: string }>("INSERT INTO dogs DEFAULT VALUES RETURNING public_id");
      assert.notEqual(kept.rows[0]?.public_id, skipped);
      assert.match(kept.rows[0]?.public_id ?? "", /^DOG-/);
    } finally {
      client.release();
    }
  });
});
