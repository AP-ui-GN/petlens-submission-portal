import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decodeBase32, encodeBase32, totpAt, totpUri, verifyTotp } from "../../src/server/auth/totp";

describe("totp", () => {
  it("matches the RFC 6238 SHA-1 test vector", () => {
    const secret = encodeBase32(Buffer.from("12345678901234567890", "ascii"));
    assert.equal(secret, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    assert.equal(decodeBase32(secret).toString("ascii"), "12345678901234567890");
    assert.equal(totpAt(secret, 59_000, 8), "94287082");
    assert.equal(verifyTotp(secret, totpAt(secret, Date.now())), true);
    assert.equal(verifyTotp(secret, "000000"), false);
  });

  it("builds an authenticator otpauth URI", () => {
    const uri = totpUri({ secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", email: "petlens.app@gmail.com" });
    assert.match(uri, /^otpauth:\/\/totp\//);
    assert.match(uri, /secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ/);
    assert.match(uri, /issuer=PetLens/);
  });
});
