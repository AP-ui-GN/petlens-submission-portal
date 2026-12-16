import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { googleIdTokenProblem } from "../../src/server/auth/admin";

describe("google id token", () => {
  it("rejects a token whose audience is not the configured client", () => {
    const problem = googleIdTokenProblem(
      { email: "a@petlens.app", email_verified: "true", aud: "other", iss: "https://accounts.google.com", exp: Math.floor(Date.now() / 1000) + 60 },
      { GOOGLE_OAUTH_CLIENT_ID: "expected-client", PETLENS_ENV: "production" } as unknown as NodeJS.ProcessEnv,
    );
    assert.match(problem ?? "", /audience/);
  });

  it("requires an audience configuration in production", () => {
    const problem = googleIdTokenProblem(
      { email: "a@petlens.app", email_verified: "true", aud: "client", iss: "accounts.google.com", exp: Math.floor(Date.now() / 1000) + 60 },
      { PETLENS_ENV: "production" } as unknown as NodeJS.ProcessEnv,
    );
    assert.match(problem ?? "", /not configured/);
  });
});
