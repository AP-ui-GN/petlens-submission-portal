import { loadLocalEnv } from "../src/server/env-file";
import { reconcileStorageInventory } from "../src/server/storage/inventory";
import { closePool } from "../src/server/db/pool";

loadLocalEnv();

async function main() {
  const verifyChecksums = process.argv.includes("--checksums");
  const report = await reconcileStorageInventory({ verifyChecksums });
  process.stdout.write(`${JSON.stringify({
    ok: report.missing === 0,
    checked: report.checked,
    missing: report.missing,
    historical: report.historical,
    orphans: report.orphans,
    missingKeys: report.missingKeys,
    orphanKeys: report.orphanKeys,
  })}\n`);
  if (report.missing > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "Inventory failed."}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });
