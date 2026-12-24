import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { applyDogPlan, replaceSubmissionContributors } from "../../src/server/services/identity";
import { finalizePortalSubmission } from "../../src/server/services/submissions";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("finalize record persistence", () => {
  it("saves notes, research details, and organization corrected before finalize", async () => {
    await resetDatabase();
    const created = await sampleSubmission("finalize-record");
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
    await recordChunk(session.id, 4, "drive-finalize-record");
    await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 0,
      record: {
        fullName: "Ruth Chen",
        email: "r.chen.finalize-record@northbank.edu",
        organizationName: "Northbank Clinic",
        fieldOfResearch: "Orthopedic gait",
        researchDetails: "Corrected side-view trot protocol.",
        notes: "Corrected notes. The protocol covers the walkway. Side videos show the stride.",
      },
    });
    const row = await getPool().query<{ notes: string; research_details: string; field_of_research: string; organization: string }>(
      `SELECT s.notes, s.research_details, s.field_of_research, o.name AS organization
       FROM submissions s JOIN organizations o ON o.id = s.organization_id
       WHERE s.public_id = $1`,
      [created.submissionId],
    );
    assert.equal(row.rows[0]?.organization, "Northbank Clinic");
    assert.equal(row.rows[0]?.field_of_research, "Orthopedic gait");
    assert.equal(row.rows[0]?.research_details, "Corrected side-view trot protocol.");
    assert.match(row.rows[0]?.notes ?? "", /Corrected notes/);
  });

  it("ignores a blank additional researcher and rejects a non-numeric provided age", async () => {
    await resetDatabase();
    const created = await sampleSubmission("finalize-blank");
    const submission = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [created.submissionId]);
    const submissionId = Number(submission.rows[0]?.id);
    await replaceSubmissionContributors(submissionId, [
      { fullName: "TEST DATA PI", email: "pi@example.edu", role: "principal_investigator" },
      { fullName: "   ", email: "", role: "contributor" },
    ]);
    const contributors = await getPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM submission_contributors");
    assert.equal(contributors.rows[0]?.count, 1);
    await assert.rejects(
      () => applyDogPlan(submissionId, [{
        clientRef: crypto.randomUUID(),
        label: "A",
        ageMonths: Number("12x"),
        ageMonthsStatus: "provided",
      }]),
      /age is marked provided/,
    );
  });
});
