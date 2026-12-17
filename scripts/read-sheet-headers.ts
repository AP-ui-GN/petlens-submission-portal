import { loadLocalEnv } from "../src/server/env-file";
import { readGoogleConfig } from "../src/server/google/config";
import { requestAccessToken } from "../src/server/google/auth";
import { googleJson } from "../src/server/google/http";

loadLocalEnv();

const TABS = ["OWNER DATA", "DOG DATA", "CONSENT", "RESPONSES", "BATCH SUBMISSIONS", "SUBMISSIONS"];

async function main() {
  const config = readGoogleConfig();
  if (!config) {
    console.log(JSON.stringify({ status: "NO_CONFIG" }));
    return;
  }
  const token = await requestAccessToken(config, fetch);
  const out = [];
  for (const tab of TABS) {
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}/values/${encodeURIComponent(`${tab}!1:1`)}`;
    try {
      const payload = await googleJson<{ values?: string[][] }>(fetch, url, token);
      out.push({ tab, present: true, headers: (payload.values?.[0] ?? []).map((cell) => String(cell)) });
    } catch (error) {
      out.push({ tab, present: false, message: error instanceof Error ? error.message : "unreadable" });
    }
  }
  console.log(JSON.stringify(out));
}

main().catch((error: unknown) => {
  console.log(JSON.stringify({ status: "FAILED", message: error instanceof Error ? error.message : "unreadable" }));
  process.exit(1);
});
