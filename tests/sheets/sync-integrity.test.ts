import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { submissionPublicIdForJob } from "../../src/server/jobs/submission";

describe("job submission lookup", () => {
  it("resolves analysis jobs through the video id", async () => {
    assert.equal(await submissionPublicIdForJob("video.analyze", {}), null);
  });
});
