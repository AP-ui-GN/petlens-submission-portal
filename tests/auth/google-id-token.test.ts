import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hashPassword, passwordProblem, verifyPassword } from "../../src/server/auth/password";

describe("independent password authentication", () => {
  it("rejects short passwords and verifies a stored hash", async () => {
    assert.equal(passwordProblem("short") !== null, true);
    const stored = await hashPassword("a-long-enough-password");
    assert.equal(await verifyPassword("a-long-enough-password", stored), true);
    assert.equal(await verifyPassword("another-long-password", stored), false);
  });
});
