import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { storageUsage } from "../../src/server/storage/quota";
import { resetDatabase } from "../helpers/db";

describe("storage usage", () => {
  it("reports remaining quota from stored objects", async () => {
    await resetDatabase();
    const usage = await storageUsage();
    assert.equal(usage.quotaBytes > 0, true);
    assert.equal(usage.acceptingUploads, true);
  });
});
