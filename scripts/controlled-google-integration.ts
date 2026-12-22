import { loadLocalEnv } from "../src/server/env-file";
import { missingGoogleEnv } from "../src/server/env";
import { GOOGLE_ACCOUNT, SPREADSHEET_NAME, readGoogleConfig } from "../src/server/google/config";
import { requestAccessToken, assertPetLensAccount } from "../src/server/google/auth";
import { googleJson } from "../src/server/google/http";
import { findIncomingVideosFolder, reviewDestinationFolder } from "../src/server/storage/drive-folders";

loadLocalEnv();

async function main() {
  const missing = missingGoogleEnv();
  if (missing.length > 0) {
    console.log(JSON.stringify({ status: "BLOCKED", liveCalls: 0, missing, reason: "Disposable Google credentials and folder ids are not set." }));
    process.exit(2);
  }
  if (process.env.PETLENS_DISPOSABLE_GOOGLE !== "1") {
    console.log(JSON.stringify({ status: "BLOCKED", liveCalls: 0, reason: "Set PETLENS_DISPOSABLE_GOOGLE=1 only for a disposable Drive root and spreadsheet." }));
    process.exit(2);
  }
  const config = readGoogleConfig();
  if (!config) {
    console.log(JSON.stringify({ status: "BLOCKED", liveCalls: 0, reason: "Google configuration is incomplete." }));
    process.exit(2);
  }
  const token = await requestAccessToken(config, fetch);
  const email = await assertPetLensAccount(token, fetch);
  const spreadsheet = await googleJson<{ properties?: { title?: string } }>(
    fetch,
    `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}?fields=properties.title`,
    token,
  );
  const title = spreadsheet.properties?.title ?? "";
  if (title === SPREADSHEET_NAME || title === "Data - PETLENS FORM") {
    console.log(JSON.stringify({ status: "BLOCKED", liveCalls: 1, reason: "The configured spreadsheet is the operational workbook. Nothing was written." }));
    process.exit(2);
  }
  await findIncomingVideosFolder(token, fetch);
  await reviewDestinationFolder(token, "approved", fetch);
  await reviewDestinationFolder(token, "rejected", fetch);
  console.log(JSON.stringify({
    status: "READ_ONLY_READY",
    account: email,
    expectedAccount: GOOGLE_ACCOUNT,
    spreadsheet: title,
    note: "Folder ids resolved inside the configured root. No file was uploaded and no sheet cell was written.",
  }));
}

main().catch((error) => {
  console.log(JSON.stringify({ status: "BLOCKED", liveCalls: 0, reason: error instanceof Error ? error.message : "Google check failed." }));
  process.exit(2);
});
