import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assignFileKey, readFileKeyMap } from "../../src/lib/file-keys";

describe("file identity keys", () => {
  it("keeps a separate key for a second file with the same name, size, and time", () => {
    const fingerprint = "walk.mp4:10:1:walk.mp4";
    const taken = new Set<string>();
    const first = assignFileKey({}, fingerprint, taken, () => "key-1");
    const second = assignFileKey(first.map, fingerprint, taken, () => "key-2");
    assert.equal(first.key, "key-1");
    assert.equal(second.key, "key-2");
    const restored = readFileKeyMap(JSON.stringify(second.map));
    const again = new Set<string>();
    const resumedFirst = assignFileKey(restored, fingerprint, again, () => "new");
    const resumedSecond = assignFileKey(resumedFirst.map, fingerprint, again, () => "new");
    assert.equal(resumedFirst.key, "key-1");
    assert.equal(resumedSecond.key, "key-2");
  });

  it("reads a key stored by an older single-string map", () => {
    const map = readFileKeyMap(JSON.stringify({ "walk.mp4:10:1:walk.mp4": "legacy-key" }));
    const taken = new Set<string>();
    const assigned = assignFileKey(map, "walk.mp4:10:1:walk.mp4", taken, () => "new");
    assert.equal(assigned.key, "legacy-key");
  });
});
