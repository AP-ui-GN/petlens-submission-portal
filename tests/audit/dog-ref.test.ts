import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { finalizePortalSubmission } from "../../src/server/services/submissions";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

const record = {
  fullName: "Ruth Chen",
  email: "r.chen.dog-ref@northbank.edu",
  organizationName: "Northbank",
  fieldOfResearch: "Gait",
  researchDetails: "Side view.",
  notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
};

describe("dog plan identity", () => {
  it("rejects a non-uuid dog reference and leaves the submission unfinalized", async () => {
    await resetDatabase();
    const created = await sampleSubmission("dog-ref");
    const key = crypto.randomUUID();
    const session = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: key,
      name: "clip.mp4",
      relativePath: "clip.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    await recordChunk(session.id, 4, "drive-dog-ref");
    await assert.rejects(
      () => finalizePortalSubmission({
        config: null,
        submissionId: created.submissionId,
        uploadToken: created.uploadToken ?? "",
        failedCount: 0,
        record,
        dogs: [{ clientRef: "dog-a", label: "A", breedReported: "Mix", breedReportedStatus: "provided", files: [key] }],
      }),
      /Each dog needs its own id/,
    );
    const status = await getPool().query<{ intake_status: string }>("SELECT intake_status FROM submissions WHERE public_id = $1", [created.submissionId]);
    const dogs = await getPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM dog_entries");
    assert.equal(status.rows[0]?.intake_status === "finalized", false);
    assert.equal(dogs.rows[0]?.count, 0);
  });

  it("keeps two dogs and their videos on separate entries", async () => {
    await resetDatabase();
    const created = await sampleSubmission("dog-split");
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();
    for (const [key, name] of [[first, "one.mp4"], [second, "two.mp4"]] as const) {
      const session = await reserveUpload({
        submissionId: created.submissionId,
        clientFileKey: key,
        name,
        relativePath: name,
        category: "video",
        size: 4,
        mimeType: "video/mp4",
        maxSubmissionBytes: 1000,
      });
      await recordChunk(session.id, 4, `drive-${name}`);
    }
    const dogA = crypto.randomUUID();
    const dogB = crypto.randomUUID();
    await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 0,
      record: { ...record, email: "r.chen.dog-split@northbank.edu" },
      dogs: [
        { clientRef: dogA, label: "A", breedReported: "Mix", breedReportedStatus: "provided", files: [first] },
        { clientRef: dogB, label: "B", breedReportedStatus: "unknown", ageMonthsStatus: "not_provided", weightKgStatus: "unknown", files: [second] },
      ],
    });
    const rows = await getPool().query<{ label: string; breed_reported: string | null; breed_reported_status: string; file: string }>(
      `SELECT de.researcher_label AS label, de.breed_reported, de.breed_reported_status, v.client_file_key AS file
       FROM dog_entries de JOIN videos v ON v.dog_entry_id = de.id
       ORDER BY de.researcher_label`,
    );
    assert.equal(rows.rows.length, 2);
    assert.equal(rows.rows[0]?.file, first);
    assert.equal(rows.rows[0]?.breed_reported, "Mix");
    assert.equal(rows.rows[1]?.file, second);
    assert.equal(rows.rows[1]?.breed_reported, null);
    assert.equal(rows.rows[1]?.breed_reported_status, "unknown");
  });
});
