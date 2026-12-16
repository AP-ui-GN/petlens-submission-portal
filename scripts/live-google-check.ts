import { loadLocalEnv } from "../src/server/env-file";
import { missingGoogleEnv } from "../src/server/env";

loadLocalEnv();

const REQUIRED = ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_OAUTH_REFRESH_TOKEN", "GOOGLE_SHEET_ID", "GOOGLE_INCOMING_FOLDER_ID"] as const;

async function main() {
  const missing = missingGoogleEnv().filter((name) => (REQUIRED as readonly string[]).includes(name));
  if (missing.length > 0) {
    console.log(JSON.stringify({ status: "BLOCKED", liveCalls: 0, missing }));
    process.exit(2);
  }
  const { readGoogleConfig, GOOGLE_ACCOUNT, PROTECTED_TABS } = await import("../src/server/google/config");
  const { requestAccessToken, assertPetLensAccount } = await import("../src/server/google/auth");
  const { googleJson } = await import("../src/server/google/http");
  const config = readGoogleConfig();
  if (!config) {
    console.log(JSON.stringify({ status: "BLOCKED", liveCalls: 0, missing: [...REQUIRED] }));
    process.exit(2);
  }
  const token = await requestAccessToken(config, fetch);
  const email = await assertPetLensAccount(token, fetch);
  const spreadsheet = await googleJson<{ properties?: { title?: string }; sheets?: { properties?: { title?: string } }[] }>(
    fetch,
    `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}?fields=properties.title,sheets.properties.title`,
    token,
  );
  const folders = await googleJson<{ files?: { id: string; name: string }[] }>(
    fetch,
    "https://www.googleapis.com/drive/v3/files?q=" +
      encodeURIComponent("name='Petlens Dataset' and mimeType='application/vnd.google-apps.folder' and trashed=false") +
      "&fields=files(id,name)",
    token,
  );
  console.log(
    JSON.stringify({
      status: "READ_ONLY",
      account: email,
      expectedAccount: GOOGLE_ACCOUNT,
      spreadsheet: spreadsheet.properties?.title ?? "",
      tabs: (spreadsheet.sheets ?? []).map((sheet) => sheet.properties?.title ?? ""),
      protectedTabs: [...PROTECTED_TABS],
      datasetFolders: folders.files ?? [],
    }),
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "The Google check failed.";
  console.log(JSON.stringify({ status: "FAILED", liveCalls: "attempted", message }));
  process.exit(1);
});
