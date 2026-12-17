import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { applyDogPlan, confirmDogLink, effectivePermission, undoDogLink } from "../../src/server/services/identity";
import { reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("dog identity", () => {
  it("keeps a claimed dog unverified and lets an administrator link and undo it", async () => {
    await resetDatabase();
    const existing = await getPool().query<{ id: string; public_id: string }>("INSERT INTO dogs DEFAULT VALUES RETURNING id, public_id");
    const created = await sampleSubmission("dogs");
    const clientRef = crypto.randomUUID();
    const fileKey = crypto.randomUUID();
    await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: fileKey,
      name: "walk.mp4",
      relativePath: "walk.mp4",
      category: "video",
      size: 12,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    const submission = await getPool().query<{ id: string }>("SELECT id FROM submissions WHERE public_id = $1", [created.submissionId]);
    await applyDogPlan(Number(submission.rows[0]?.id), [
      { clientRef, label: "Ada", claimedDogPublicId: existing.rows[0]?.public_id, files: [fileKey], breedReportedStatus: "unknown" },
    ]);
    const entry = await getPool().query<{ id: string; dog_id: string; claimed_dog_public_id: string }>(
      "SELECT id, dog_id, claimed_dog_public_id FROM dog_entries",
    );
    assert.equal(entry.rows[0]?.claimed_dog_public_id, existing.rows[0]?.public_id);
    assert.notEqual(Number(entry.rows[0]?.dog_id), Number(existing.rows[0]?.id));
    const candidate = await getPool().query("SELECT status FROM dog_match_candidates");
    assert.equal(candidate.rows[0]?.status, "pending");
    const admin = await getPool().query<{ id: string }>(
      `INSERT INTO admin_users (email, display_name, role) VALUES ('owner@petlens.test', 'Owner', 'owner') RETURNING id`,
    );
    await confirmDogLink(Number(entry.rows[0]?.id), Number(existing.rows[0]?.id), Number(admin.rows[0]?.id));
    const linked = await getPool().query<{ dog_id: string }>("SELECT dog_id FROM dog_entries");
    assert.equal(Number(linked.rows[0]?.dog_id), Number(existing.rows[0]?.id));
    await undoDogLink(Number(entry.rows[0]?.id), Number(admin.rows[0]?.id));
    const undone = await getPool().query<{ dog_id: string }>("SELECT dog_id FROM dog_entries");
    assert.equal(Number(undone.rows[0]?.dog_id), Number(entry.rows[0]?.dog_id));
    const permission = await effectivePermission(Number((await getPool().query("SELECT id FROM videos")).rows[0]?.id));
    assert.equal(permission.allowsDatasetAccess, false);
  });
});
