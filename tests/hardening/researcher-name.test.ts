import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { submissionDetail } from "../../src/server/services/admin-queries";
import { createResearchSubmission } from "../../src/server/services/submissions";
import { consentProof, resetDatabase } from "../helpers/db";

describe("researcher name preservation", () => {
  it("keeps the name accepted on an earlier submission when the same email submits again", async () => {
    await resetDatabase();
    const proof = await consentProof();
    const first = await createResearchSubmission({
      fullName: "First Accepted Name",
      email: "same.researcher@example.edu",
      organizationName: "Northbank",
      fieldOfResearch: "Gait",
      researchDetails: "Side view.",
      notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
      idempotencyKey: crypto.randomUUID(),
      ...proof,
    });
    await createResearchSubmission({
      fullName: "Later Different Name",
      email: "same.researcher@example.edu",
      organizationName: "Northbank",
      fieldOfResearch: "Gait",
      researchDetails: "Side view.",
      notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
      idempotencyKey: crypto.randomUUID(),
      ...proof,
    });
    const detail = await submissionDetail(first.submissionId);
    assert.equal(detail?.submission.full_name, "First Accepted Name");
  });
});
