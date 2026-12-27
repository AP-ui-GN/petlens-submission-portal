import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { recordingGaps } from "../../src/server/services/quality";

describe("recording quality", () => {
  it("keeps unknown facts separate from facts that were never provided", () => {
    const gaps = recordingGaps({
      storageStatus: "stored",
      dogId: null,
      reviewStatus: "incoming",
      organizationStatus: "not_requested",
      recordedOnStatus: "unknown",
      surfaceStatus: "not_provided",
      cameraAngleStatus: "provided",
      gaitStatus: "not_applicable",
      slowMotionStatus: "not_provided",
      permissionStatus: "not_provided",
      movementDirectionStatus: "not_provided",
      lightingStatus: "unknown",
    });
    assert.deepEqual(gaps.unknown, ["recording date", "lighting"]);
    assert.equal(gaps.missing.includes("dog"), true);
    assert.equal(gaps.missing.includes("surface"), true);
    assert.equal(gaps.missing.includes("movement direction"), true);
    assert.equal(gaps.unknown.includes("lighting"), true);
    assert.equal(gaps.missing.includes("recording date"), false);
    assert.equal(gaps.awaitingReview, true);
    assert.equal(gaps.organized, false);
  });
});
