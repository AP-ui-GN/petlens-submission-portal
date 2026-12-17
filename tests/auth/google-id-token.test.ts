import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from "jose";
import { googleIdTokenProblem, verifyGoogleIdToken } from "../../src/server/auth/google-id-token";

const env = { GOOGLE_OAUTH_CLIENT_ID: "expected-client", PETLENS_ENV: "production" } as unknown as NodeJS.ProcessEnv;

describe("google id token", () => {
  it("rejects a token whose audience is not the configured client", () => {
    const problem = googleIdTokenProblem(
      { email: "a@petlens.app", email_verified: "true", aud: "other", iss: "https://accounts.google.com", exp: Math.floor(Date.now() / 1000) + 60 },
      env,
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

  it("requires a verified email, a known issuer, and an expiry", () => {
    const base = { email: "a@petlens.app", email_verified: true, aud: "expected-client", iss: "https://accounts.google.com", exp: Math.floor(Date.now() / 1000) + 60 };
    assert.match(googleIdTokenProblem({ ...base, email_verified: false }, env) ?? "", /confirm/);
    assert.match(googleIdTokenProblem({ ...base, email_verified: undefined }, env) ?? "", /confirm/);
    assert.match(googleIdTokenProblem({ ...base, iss: "https://evil.example" }, env) ?? "", /issuer/);
    assert.match(googleIdTokenProblem({ ...base, exp: undefined }, env) ?? "", /expired/);
    assert.equal(googleIdTokenProblem(base, env), null);
  });

  it("accepts a locally signed token and rejects a bad signature, issuer, audience, and expiry", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const jwk = await exportJWK(publicKey);
    jwk.alg = "RS256";
    jwk.kid = "test-key";
    const keys: JWTVerifyGetKey = createLocalJWKSet({ keys: [jwk] });
    const token = await sign(privateKey, { aud: "expected-client" });
    assert.equal(await verifyGoogleIdToken(token, env, keys), "a@petlens.app");

    const other = await generateKeyPair("RS256");
    const forged = await sign(other.privateKey, { aud: "expected-client" });
    const wrongIssuer = await sign(privateKey, { iss: "https://evil.example" });
    const wrongAudience = await sign(privateKey, { aud: "other-client" });
    const expired = await sign(privateKey, { exp: Math.floor(Date.now() / 1000) - 120 });
    await assert.rejects(() => verifyGoogleIdToken(forged, env, keys), /confirm/);
    await assert.rejects(() => verifyGoogleIdToken(wrongIssuer, env, keys), /issuer/);
    await assert.rejects(() => verifyGoogleIdToken(wrongAudience, env, keys), /audience/);
    await assert.rejects(() => verifyGoogleIdToken(expired, env, keys), /expired/);

    const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    const body = Buffer.from(JSON.stringify({ email: "a@petlens.app", email_verified: true, iss: "https://accounts.google.com", aud: "expected-client", exp: Math.floor(Date.now() / 1000) + 60 })).toString("base64url");
    await assert.rejects(() => verifyGoogleIdToken(`${header}.${body}.`, env, keys), /confirm/);
  });
});

function sign(privateKey: CryptoKey, overrides: { aud?: string; iss?: string; exp?: number }) {
  return new SignJWT({ email: "a@petlens.app", email_verified: true })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(overrides.iss ?? "https://accounts.google.com")
    .setAudience(overrides.aud ?? "expected-client")
    .setExpirationTime(overrides.exp ?? "2m")
    .setSubject("user")
    .sign(privateKey);
}
