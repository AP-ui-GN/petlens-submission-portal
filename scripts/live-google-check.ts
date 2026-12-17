import { loadLocalEnv } from "../src/server/env-file";
import { missingGoogleEnv } from "../src/server/env";

loadLocalEnv();

async function main() {
  const missing = missingGoogleEnv();
  if (missing.length > 0) {
    console.log(JSON.stringify({ status: "BLOCKED", liveCalls: 0, missing }));
    process.exit(2);
  }
  const { readGoogleConfig, GOOGLE_ACCOUNT, PROTECTED_TABS } = await import("../src/server/google/config");
  const { requestAccessToken, assertPetLensAccount } = await import("../src/server/google/auth");
  const { googleJson } = await import("../src/server/google/http");
  const { findIncomingVideosFolder, reviewDestinationFolder } = await import("../src/server/storage/drive-folders");
  const config = readGoogleConfig();
  if (!config) {
    console.log(JSON.stringify({ status: "BLOCKED", liveCalls: 0, missing: ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_OAUTH_REFRESH_TOKEN", "GOOGLE_SHEET_ID"] }));
    process.exit(2);
  }
  const token = await requestAccessToken(config, fetch);
  const email = await assertPetLensAccount(token, fetch);
  const spreadsheet = await googleJson<{ properties?: { title?: string }; sheets?: { properties?: { title?: string } }[] }>(
    fetch,
    `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}?fields=properties.title,sheets.properties.title`,
    token,
  );
  await findIncomingVideosFolder(token, fetch);
  await reviewDestinationFolder(token, "approved", fetch);
  await reviewDestinationFolder(token, "rejected", fetch);
  console.log(
    JSON.stringify({
      status: "READ_ONLY",
      account: email,
      expectedAccount: GOOGLE_ACCOUNT,
      spreadsheet: spreadsheet.properties?.title ?? "",
      tabs: (spreadsheet.sheets ?? []).map((sheet) => sheet.properties?.title ?? ""),
      protectedTabs: [...PROTECTED_TABS],
      folders: { incomingInsideRoot: true, approvedInsideRoot: true, rejectedInsideRoot: true },
    }),
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "The Google check failed.";
  console.log(JSON.stringify({ status: "FAILED", liveCalls: "attempted", message }));
  process.exit(1);
});
