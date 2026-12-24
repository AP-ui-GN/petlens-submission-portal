import { createServer } from "node:http";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { loadLocalEnv } from "../src/server/env-file";
import { GOOGLE_ACCOUNT } from "../src/server/google/config";

const envFile = process.env.PETLENS_OAUTH_ENV_FILE ?? ".env.disposable.local";
const redirectUri = "http://127.0.0.1:53682/callback";
const scopes = "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/spreadsheets";

loadLocalEnv(envFile);

function required(name: string) {
  const value = process.env[name]?.trim() ?? "";
  if (!value) throw new Error(`${name} is missing. Nothing was changed.`);
  return value;
}

async function refreshStatus() {
  const body = new URLSearchParams({
    client_id: required("GOOGLE_OAUTH_CLIENT_ID"),
    client_secret: required("GOOGLE_OAUTH_CLIENT_SECRET"),
    refresh_token: required("GOOGLE_OAUTH_REFRESH_TOKEN"),
    grant_type: "refresh_token",
  });
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const payload = (await response.json().catch(() => null)) as { access_token?: string; error?: string; error_description?: string } | null;
  if (!response.ok || !payload?.access_token) {
    console.log(JSON.stringify({
      status: "BLOCKED",
      error: payload?.error ?? "token_refresh_failed",
      reason: payload?.error === "invalid_grant" ? "The refresh token is expired or revoked." : "Google did not refresh access.",
    }));
    process.exit(2);
  }
  const about = await fetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)", {
    headers: { authorization: `Bearer ${payload.access_token}` },
  });
  const account = (await about.json().catch(() => null)) as { user?: { emailAddress?: string } } | null;
  const email = account?.user?.emailAddress?.toLowerCase() ?? "";
  if (email !== GOOGLE_ACCOUNT) {
    console.log(JSON.stringify({ status: "BLOCKED", reason: "The Google account is not petlens.app@gmail.com." }));
    process.exit(2);
  }
  const sheetId = process.env.GOOGLE_SHEET_ID?.trim() ?? "";
  if (!sheetId) {
    console.log(JSON.stringify({ status: "BLOCKED", reason: "GOOGLE_SHEET_ID is missing. Drive access alone is not enough." }));
    process.exit(2);
  }
  const sheet = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=properties.title`, {
    headers: { authorization: `Bearer ${payload.access_token}` },
  });
  if (!sheet.ok) {
    console.log(JSON.stringify({ status: "BLOCKED", reason: "Google Sheets did not accept the refreshed access." }));
    process.exit(2);
  }
  console.log(JSON.stringify({ status: "TOKEN_OK", account: email, drive: "ok", sheets: "ok" }));
}

function writeRefreshToken(refreshToken: string) {
  const current = readFileSync(envFile, "utf8");
  const next = current.match(/^GOOGLE_OAUTH_REFRESH_TOKEN=/m)
    ? current.replace(/^GOOGLE_OAUTH_REFRESH_TOKEN=.*$/m, `GOOGLE_OAUTH_REFRESH_TOKEN=${refreshToken}`)
    : `${current.trimEnd()}\nGOOGLE_OAUTH_REFRESH_TOKEN=${refreshToken}\n`;
  writeFileSync(envFile, next, { mode: 0o600 });
  chmodSync(envFile, 0o600);
}

async function authorize() {
  const clientId = required("GOOGLE_OAUTH_CLIENT_ID");
  const clientSecret = required("GOOGLE_OAUTH_CLIENT_SECRET");
  const state = crypto.randomUUID();
  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", scopes);
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("prompt", "consent");
  authUrl.searchParams.set("state", state);
  writeFileSync("/tmp/petlens-oauth-url.txt", `${authUrl.toString()}\n`, { mode: 0o600 });
  console.log(JSON.stringify({
    status: "WAITING_FOR_AUTHORIZATION",
    account: GOOGLE_ACCOUNT,
    redirectUri,
    urlFile: "/tmp/petlens-oauth-url.txt",
    note: "Open the URL file on this machine. Sign in as petlens.app@gmail.com. Do not paste the token or the code into chat.",
  }));

  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", redirectUri);
      if (url.pathname !== "/callback") {
        response.writeHead(404);
        response.end();
        return;
      }
      if (url.searchParams.get("state") !== state || !url.searchParams.get("code")) {
        response.writeHead(400, { "content-type": "text/plain" });
        response.end("Authorization was not completed.");
        return;
      }
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("Authorization received. You can close this page.");
      server.close();
      resolve(url.searchParams.get("code") ?? "");
    });
    server.listen(53682, "127.0.0.1");
    setTimeout(() => {
      server.close();
      reject(new Error("Authorization timed out. Nothing was changed."));
    }, 10 * 60 * 1000).unref();
  });

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
    }),
  });
  const payload = (await tokenResponse.json().catch(() => null)) as { refresh_token?: string; access_token?: string; error?: string } | null;
  if (!tokenResponse.ok || !payload?.refresh_token || !payload.access_token) {
    throw new Error("Google did not return a refresh token. Nothing was changed.");
  }
  const about = await fetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)", {
    headers: { authorization: `Bearer ${payload.access_token}` },
  });
  const account = (await about.json().catch(() => null)) as { user?: { emailAddress?: string } } | null;
  if ((account?.user?.emailAddress ?? "").toLowerCase() !== GOOGLE_ACCOUNT) {
    throw new Error("The Google account is not petlens.app@gmail.com. Nothing was changed.");
  }
  writeRefreshToken(payload.refresh_token);
  process.env.GOOGLE_OAUTH_REFRESH_TOKEN = payload.refresh_token;
  await refreshStatus();
}

const mode = process.argv[2] ?? "check";
const run = mode === "authorize" ? authorize() : refreshStatus();
run.catch((error) => {
  console.log(JSON.stringify({ status: "BLOCKED", reason: error instanceof Error ? error.message : "OAuth recovery failed." }));
  process.exit(2);
});
