import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readSubmissionDraft } from "../src/lib/submission-draft";

describe("submission draft", () => {
  it("restores a saved draft and ignores a damaged one", () => {
    const draft = readSubmissionDraft(JSON.stringify({
      step: 2,
      researcher: {
        fullName: "TEST DATA Researcher",
        email: "test.data@example.edu",
        organizationName: "TEST DATA University",
        fieldOfResearch: "Gait",
        researchDetails: "",
      },
      notes: "TEST DATA notes",
      dogs: [],
      contributors: [{ fullName: "TEST DATA PI", email: "", role: "contributor" }],
      fileDogs: {},
      videoMeta: {},
      documentMeta: {},
    }));
    assert.equal(draft?.step, 2);
    assert.equal(draft?.contributors[0]?.fullName, "TEST DATA PI");
    assert.equal(readSubmissionDraft("{"), null);
  });
});
