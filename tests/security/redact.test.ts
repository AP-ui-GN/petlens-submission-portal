import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { redactSecrets } from "../../src/server/log";

describe("log redaction", () => {
  it("removes database urls, client secrets, and bearer tokens", () => {
    const line = redactSecrets(
      "postgres://petlens_app:secret@127.0.0.1:5432/petlens GOCSPX-exampleSecretValue Bearer ya29.token 1//example-refresh",
    );
    assert.equal(line.includes("secret@"), false);
    assert.equal(line.includes("GOCSPX-"), false);
    assert.equal(line.includes("ya29."), false);
    assert.equal(line.includes("1//"), false);
    assert.match(line, /\[redacted\]/);
  });
});
