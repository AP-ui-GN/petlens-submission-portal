import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { searchSubmissions } from "../../src/server/services/admin-queries";
import { applyDogPlan } from "../../src/server/services/identity";
import { authorizeSubmission, createResearchSubmission, finalizePortalSubmission } from "../../src/server/services/submissions";
import { claimJobs } from "../../src/server/jobs/queue";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { consentProof, resetDatabase, sampleSubmission } from "../helpers/db";

const record = {
  fullName: "TEST DATA Researcher",
  email: "test.data.concurrent@example.edu",
  organizationName: "TEST DATA Organization",
  fieldOfResearch: "Gait",
  researchDetails: "TEST DATA",
  notes: "TEST DATA / NOT APPROVED. A dog is short-striding. The protocol covers the walkway. Side videos show the stride.",
};

async function storedSubmission(suffix: string) {
  const created = await sampleSubmission(suffix);
  const session = await reserveUpload({
    submissionId: created.submissionId,
    clientFileKey: crypto.randomUUID(),
    name: "same.mp4",
    relativePath: "same.mp4",
    category: "video",
    size: 4,
    mimeType: "video/mp4",
    maxSubmissionBytes: 10_000,
  });
  await recordChunk(session.id, 4, `drive-${suffix}`);
  return created;
}

describe("hardening concurrency and security", () => {
  it("keeps 50 simultaneous submissions unique and isolated", async () => {
    await resetDatabase();
    const proof = await consentProof();
    const created = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        createResearchSubmission({
          ...record,
          email: `test.data.concurrent.${index}@example.edu`,
          organizationName: index % 2 === 0 ? "TEST DATA Org A" : "TEST DATA Org B",
          idempotencyKey: crypto.randomUUID(),
          ...proof,
        }),
      ),
    );
    const ids = created.map((row) => row.submissionId);
    assert.equal(new Set(ids).size, 50);
    assert.equal(created.every((row) => typeof row.uploadToken === "string" && row.uploadToken.length > 10), true);
    const first = created[0];
    const second = created[1];
    assert.equal(await authorizeSubmission(first?.submissionId ?? "", second?.uploadToken ?? ""), null);
    assert.ok(await authorizeSubmission(first?.submissionId ?? "", first?.uploadToken ?? ""));
  });

  it("finalizes one submission once when two requests race", async () => {
    await resetDatabase();
    const created = await storedSubmission("race-finalize");
    const input = {
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 0,
      record: { ...record, email: "r.chen.race-finalize@northbank.edu" },
    };
    const results = await Promise.allSettled([finalizePortalSubmission(input), finalizePortalSubmission(input)]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    assert.equal(fulfilled.length, 2);
    const status = await getPool().query<{ intake_status: string; count: number }>(
      "SELECT intake_status, (SELECT COUNT(*)::int FROM submissions) AS count FROM submissions WHERE public_id = $1",
      [created.submissionId],
    );
    assert.equal(status.rows[0]?.intake_status, "finalized");
    const jobs = await getPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM jobs WHERE kind = 'sheets.sync'");
    assert.equal((jobs.rows[0]?.count ?? 0) >= 1, true);
    const audits = await getPool().query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM audit_events WHERE action = 'submission.finalize'",
    );
    assert.equal(audits.rows[0]?.count, 1);
  });

  it("does not let a second worker take a job that is still leased", async () => {
    await resetDatabase();
    await getPool().query("INSERT INTO jobs (kind, payload) VALUES ('video.probe', '{}'), ('video.probe', '{}')");
    const claimed = await Promise.all([claimJobs(1, "worker-a"), claimJobs(1, "worker-b"), claimJobs(1, "worker-c")]);
    const ids = claimed.flat().map((job) => job.id);
    assert.equal(ids.length, 2);
    assert.equal(new Set(ids).size, 2);
  });

  it("treats admin search text as data", async () => {
    await resetDatabase();
    await storedSubmission("search-safe");
    const found = await searchSubmissions({ q: "%' OR 1=1 --" });
    assert.equal(found.rows.length, 0);
    const all = await searchSubmissions({});
    assert.equal(all.rows.length, 1);
  });

  it("keeps one owner submission's dogs separate when labels match", async () => {
    await resetDatabase();
    const first = await storedSubmission("owner-a");
    const second = await storedSubmission("owner-b");
    const firstId = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [first.submissionId]);
    const secondId = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [second.submissionId]);
    const firstVideo = await getPool().query<{ client_file_key: string }>(
      "SELECT client_file_key FROM videos WHERE submission_id = $1",
      [firstId.rows[0]?.id],
    );
    const secondVideo = await getPool().query<{ client_file_key: string }>(
      "SELECT client_file_key FROM videos WHERE submission_id = $1",
      [secondId.rows[0]?.id],
    );
    const dogA = crypto.randomUUID();
    const dogB = crypto.randomUUID();
    await applyDogPlan(Number(firstId.rows[0]?.id), [
      { clientRef: dogA, label: "Maple", files: [firstVideo.rows[0]?.client_file_key ?? ""] },
      { clientRef: dogB, label: "Maple", files: [] },
    ]);
    await applyDogPlan(Number(secondId.rows[0]?.id), [{ clientRef: crypto.randomUUID(), label: "Maple", files: [secondVideo.rows[0]?.client_file_key ?? ""] }]);
    const dogs = await getPool().query<{ count: number }>("SELECT COUNT(DISTINCT dog_id)::int AS count FROM dog_entries");
    assert.equal(dogs.rows[0]?.count, 3);
    const linked = await getPool().query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM videos v
       JOIN dog_entries de ON de.id = v.dog_entry_id
       WHERE v.submission_id <> de.submission_id`,
    );
    assert.equal(linked.rows[0]?.count, 0);
  });
});
