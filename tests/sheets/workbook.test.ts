import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listCollections } from "../../src/server/services/data-center";
import { resetDatabase } from "../helpers/db";

describe("logical collections", () => {
  it("lists the eight Data Center collections", async () => {
    await resetDatabase();
    const collections = await listCollections();
    assert.equal(collections.length, 8);
    assert.equal(collections[3]?.code, "ai_review");
  });
});
