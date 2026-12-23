import { loadLocalEnv } from "../src/server/env-file";
import { runDisposablePreflight } from "../src/server/google/disposable-preflight";
import { readGoogleConfig } from "../src/server/google/config";
import { requestAccessToken } from "../src/server/google/auth";
import { googleJson } from "../src/server/google/http";
import { syncInventoryTabs } from "../src/server/google/sheets-mirror";

loadLocalEnv(".env.disposable.local");

async function main() {
  await runDisposablePreflight();
  const config = readGoogleConfig();
  if (!config) throw new Error("missing config");
  const started = Date.now();
  await syncInventoryTabs(config, fetch, "PL-2026-0016");
  const token = await requestAccessToken(config, fetch);
  const sheet = await googleJson<{ values?: string[][] }>(
    fetch,
    `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}/values/${encodeURIComponent("VIDEO INVENTORY!A1:B")}`,
    token,
  );
  const rows = (sheet.values ?? []).slice(1);
  const ids = rows.map((row) => row[0]);
  console.log(JSON.stringify({
    syncMs: Date.now() - started,
    rows: rows.length,
    uniqueIds: new Set(ids).size,
    submission1000: rows.filter((row) => row[1] === "PL-2026-0016").length,
  }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "resync failed");
  process.exit(1);
});
