import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { searchSubmissions, submissionDetail } from "../../src/server/services/admin-queries";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("admin search", () => {
  it("filters submissions by organization and loads consent with the detail", async () => {
    await resetDatabase();
    const created = await sampleSubmission("admin");
    const rows = await searchSubmissions({ organization: "Northbank", status: "draft" });
    assert.equal(rows.some((row) => row.public_id === created.submissionId), true);
    const other = await searchSubmissions({ organization: "Missing Org" });
    assert.equal(other.length, 0);
    const detail = await submissionDetail(created.submissionId);
    assert.equal(detail?.submission.version_label, "placeholder-not-for-production");
    assert.ok(detail?.submission.accepted_at);
  });
});
