import type { GoogleConfig } from "@/server/google/config";
import { SubmissionNotSaved } from "@/server/google/errors";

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
