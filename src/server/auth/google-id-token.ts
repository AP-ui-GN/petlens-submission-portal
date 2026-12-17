import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";

const ISSUERS = ["https://accounts.google.com", "accounts.google.com"] as const;
const CLOCK_SKEW_SECONDS = 30;

let remoteKeys: JWTVerifyGetKey | undefined;

export function adminAudiences(env: NodeJS.ProcessEnv = process.env) {
  return (env.GOOGLE_ADMIN_AUDIENCE ?? env.GOOGLE_OAUTH_CLIENT_ID ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

export function googleIdTokenProblem(payload: JWTPayload | null, env: NodeJS.ProcessEnv = process.env) {
  const email = typeof payload?.email === "string" ? payload.email : "";
  const verified = payload?.email_verified;
  if (!email || (verified !== true && verified !== "true")) return "Google did not confirm this account.";
  const exp = Number(payload?.exp);
  if (!Number.isFinite(exp) || exp * 1000 + CLOCK_SKEW_SECONDS * 1000 < Date.now()) return "Google sign-in has expired.";
  if (payload?.iss !== ISSUERS[0] && payload?.iss !== ISSUERS[1]) return "Google sign-in issuer was not accepted.";
  const audiences = adminAudiences(env);
  if (env.PETLENS_ENV === "production" && audiences.length === 0) return "Google sign-in audience is not configured.";
  const audience = Array.isArray(payload?.aud) ? payload.aud[0] : payload?.aud;
  if (audiences.length > 0 && !audiences.includes(audience ?? "")) return "Google sign-in audience was not accepted.";
  return null;
}

/** Verifies a Google ID token locally. The token is not sent to Google's tokeninfo endpoint. */
export async function verifyGoogleIdToken(idToken: string, env: NodeJS.ProcessEnv = process.env, keys?: JWTVerifyGetKey) {
  const audiences = adminAudiences(env);
  if (env.PETLENS_ENV === "production" && audiences.length === 0) {
    throw new Error("Google sign-in audience is not configured.");
  }
  remoteKeys ??= createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
  let payload: JWTPayload;
  try {
    const verified = await jwtVerify(idToken, keys ?? remoteKeys, {
      algorithms: ["RS256"],
      issuer: [...ISSUERS],
      audience: audiences.length > 0 ? audiences : undefined,
      clockTolerance: CLOCK_SKEW_SECONDS,
    });
    payload = verified.payload;
  } catch (error) {
    throw new Error(messageForJose(error));
  }
  const problem = googleIdTokenProblem(payload, env);
  if (problem) throw new Error(problem);
  return String(payload.email);
}

function messageForJose(error: unknown) {
  if (error instanceof errors.JWTExpired) return "Google sign-in has expired.";
  if (error instanceof errors.JWTClaimValidationFailed) {
    if (error.claim === "aud") return "Google sign-in audience was not accepted.";
    if (error.claim === "iss") return "Google sign-in issuer was not accepted.";
    return "Google sign-in has expired.";
  }
  return "Google did not confirm this account.";
}
