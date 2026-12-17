import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { searchSubmissions, submissionDetail } from "../../src/server/services/admin-queries";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("admin search", () => {
  it("filters submissions by organization and loads consent with the detail", async () => {
    await resetDatabase();
    const created = await sampleSubmission("admin");
    const first = await searchSubmissions({ organization: "Northbank", status: "draft" });
    assert.equal(first.rows.some((row) => row.public_id === created.submissionId), true);
    const other = await searchSubmissions({ organization: "Missing Org" });
    assert.equal(other.rows.length, 0);
    const second = await sampleSubmission("admin-older");
    const newest = await searchSubmissions({ organization: "Northbank", limit: 1 });
    assert.equal(newest.rows[0]?.public_id, second.submissionId);
    assert.equal(newest.next, second.submissionId);
    const older = await searchSubmissions({ organization: "Northbank", before: newest.next ?? undefined, limit: 1 });
    assert.equal(older.rows[0]?.public_id, created.submissionId);
    const detail = await submissionDetail(created.submissionId);
    assert.equal(detail?.submission.version_label, "placeholder-not-for-production");
    assert.ok(detail?.submission.accepted_at);
  });
});
