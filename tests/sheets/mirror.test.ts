import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { finalizePortalSubmission } from "../../src/server/services/submissions";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("finalize without spreadsheet sync", () => {
  it("keeps a finalized submission in PostgreSQL and does not queue a spreadsheet job", async () => {
    await resetDatabase();
    const created = await sampleSubmission("no-sheet");
    const session = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "clip.mp4",
      relativePath: "clip.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    await recordChunk(session.id, 4, "local-clip");
    const saved = await finalizePortalSubmission({
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 0,
      record: {
        fullName: "Ruth Chen",
        email: "r.chen.no-sheet@northbank.edu",
        organizationName: "Northbank",
        fieldOfResearch: "Gait",
        researchDetails: "Side-view trot trials.",
        notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
      },
    });
    assert.equal(saved.syncPending, false);
    const jobs = await getPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM jobs WHERE kind = 'sheets.sync'");
    assert.equal(jobs.rows[0]?.count, 0);
  });
});
