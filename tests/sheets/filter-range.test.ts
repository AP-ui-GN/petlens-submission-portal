import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inventoryFilterRange } from "../../src/server/google/sheets-mirror";

describe("inventory sheet filter", () => {
  it("does not stop the filter at one thousand rows", () => {
    const range = inventoryFilterRange(7, 8);
    assert.equal(range.sheetId, 7);
    assert.equal(range.startRowIndex, 0);
    assert.equal(range.endColumnIndex, 8);
    assert.equal(Object.hasOwn(range, "endRowIndex"), false);
  });
});
