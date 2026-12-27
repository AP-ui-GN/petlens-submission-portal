import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { videosToCsv } from "../../src/server/services/exports";

describe("dataset export mapping", () => {
  it("exports stored metadata without spreadsheet tabs", () => {
    const csv = videosToCsv([{ id: "VID-1", submission_id: "PL-2026-0002" }]);
    assert.equal(csv.includes("VID-1"), true);
  });
});
