import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isSavedSubmission, storageConnectionCheck } from "../src/server/submit-response";
import { videoFileError } from "../src/lib/research-files";

describe("submission gate", () => {
  it("treats a storage check as connected and unsaved", () => {
    const result = storageConnectionCheck();
    assert.equal(result.status, 200);
    assert.equal(result.body.connected, true);
    assert.equal(result.body.saved, false);
    assert.equal(isSavedSubmission(result.body), false);
  });

  it("rejects a renamed text file that is not a video", () => {
    assert.equal(videoFileError("notes.txt", 12), "Use MP4, MOV, or AVI.");
  });
});
