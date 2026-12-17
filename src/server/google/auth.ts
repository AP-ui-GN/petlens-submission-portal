import type { GoogleConfig } from "@/server/google/config";
import { GOOGLE_ACCOUNT } from "@/server/google/config";
import { SubmissionNotSaved } from "@/server/google/errors";
import { googleJson } from "@/server/google/http";

export async function requestAccessToken(config: GoogleConfig, fetchImpl: typeof fetch) {
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: config.refreshToken,
    grant_type: "refresh_token",
  });
  const response = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const payload = (await response.json().catch(() => null)) as { access_token?: string; error?: string } | null;
  if (!response.ok || !payload?.access_token) {
    if (payload?.error === "invalid_grant") throw new SubmissionNotSaved("Google access has expired. Nothing was saved.");
    throw new SubmissionNotSaved("Google did not grant access. Nothing was saved.");
  }
  return payload.access_token;
}

export async function assertPetLensAccount(token: string, fetchImpl: typeof fetch) {
  const about = await googleJson<{ user?: { emailAddress?: string } }>(
    fetchImpl,
    "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)",
    token,
  );
  const email = about.user?.emailAddress?.toLowerCase() ?? "";
  if (email !== GOOGLE_ACCOUNT) {
    throw new SubmissionNotSaved("The Google account is not petlens.app@gmail.com. Nothing was saved.");
  }
  return email;
}
