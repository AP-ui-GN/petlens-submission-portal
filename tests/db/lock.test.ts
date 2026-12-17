import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { withSessionLock } from "../../src/server/db/lock";
import { resetDatabase } from "../helpers/db";

describe("session advisory lock", () => {
  it("releases the lock on the same connection when the work fails", async () => {
    await resetDatabase();
    await assert.rejects(withSessionLock(814299, async () => {
      throw new Error("stop");
    }), /stop/);
    const second = await Promise.race([
      withSessionLock(814299, async () => "released"),
      new Promise<string>((_, reject) => setTimeout(() => reject(new Error("lock stuck")), 2000)),
    ]);
    assert.equal(second, "released");
  });
});
