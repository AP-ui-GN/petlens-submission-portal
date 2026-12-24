import { loadLocalEnv } from "../src/server/env-file";
import { missingGoogleEnv } from "../src/server/env";
import { runDisposablePreflight } from "../src/server/google/disposable-preflight";

const envFile = process.env.PETLENS_DISPOSABLE_ENV_FILE ?? ".env.disposable.local";
loadLocalEnv(envFile);

async function main() {
  const missing = missingGoogleEnv();
  if (missing.length > 0 || process.env.PETLENS_DISPOSABLE_GOOGLE !== "1") {
    console.log(JSON.stringify({
      status: "BLOCKED",
      liveCalls: 0,
      missing: [...missing, ...(process.env.PETLENS_DISPOSABLE_GOOGLE === "1" ? [] : ["PETLENS_DISPOSABLE_GOOGLE"])],
      reason: "Disposable Google ids and PETLENS_DISPOSABLE_GOOGLE=1 are required. No Google call was made.",
    }));
    process.exit(2);
  }
  const result = await runDisposablePreflight();
  console.log(JSON.stringify({
    status: "PREFLIGHT_PASSED",
    account: result.account,
    rootName: result.rootName,
    spreadsheetTitle: result.spreadsheetTitle,
    tabs: result.tabs,
    missingTabs: result.missingTabs,
    note: "Read-only preflight. No file was uploaded and no sheet cell was written.",
  }));
}

main().catch((error) => {
  console.log(JSON.stringify({
    status: "BLOCKED",
    liveCalls: "stopped",
    reason: error instanceof Error ? error.message : "Disposable Google preflight failed.",
  }));
  process.exit(2);
});
