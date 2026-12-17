import { readFileSync } from "node:fs";
import { closePool } from "../src/server/db/pool";
import { insertPermissionType, type PermissionInstall } from "../src/server/services/permissions";

async function main() {
  const file = process.env.PERMISSION_FILE?.trim();
  if (!file) throw new Error("Set PERMISSION_FILE to a JSON file PetLens prepared. This script does not invent codes.");
  const input = JSON.parse(readFileSync(file, "utf8")) as PermissionInstall;
  const inserted = await insertPermissionType(input);
  console.log(JSON.stringify({ inserted: true, code: inserted.code, disposition: inserted.disposition, allowsDatasetAccess: inserted.allowsDatasetAccess }));
  await closePool();
}

main().catch(async (error) => {
  console.error(safeMessage(error));
  await closePool();
  process.exit(1);
});

function safeMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "The permission was not inserted.";
  return message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]");
}
