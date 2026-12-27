import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseContentRange } from "../../src/lib/content-range";

describe("upload ranges", () => {
  it("parses a content range against the declared size", () => {
    assert.deepEqual(parseContentRange("bytes 0-3/4", 4), { start: 0, end: 3, size: 4 });
    assert.equal(parseContentRange("bytes 0-3/5", 4), null);
  });
});
