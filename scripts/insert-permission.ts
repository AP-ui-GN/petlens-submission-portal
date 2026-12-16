import { readFileSync } from "node:fs";
import { closePool, getMigratePool } from "../src/server/db/pool";

type PermissionInput = {
  code?: string;
  label?: string;
  description?: string;
  disposition?: "granted" | "denied" | "limited";
};

async function main() {
  const file = process.env.PERMISSION_FILE?.trim();
  if (!file) throw new Error("Set PERMISSION_FILE to a JSON file PetLens prepared. This script does not invent codes.");
  const input = JSON.parse(readFileSync(file, "utf8")) as PermissionInput;
  const code = input.code?.trim() ?? "";
  const label = input.label?.trim() ?? "";
  const disposition = input.disposition;
  if (!/^[a-z0-9_-]{2,40}$/.test(code) || !label || !disposition) {
    throw new Error("The file needs code, label, and disposition (granted, denied, or limited).");
  }
  const allows = disposition === "granted";
  await getMigratePool().query(
    `INSERT INTO usage_permission_types (code, label, description, allows_dataset_access, disposition)
     VALUES ($1, $2, $3, $4, $5)`,
    [code, label, input.description?.trim() || null, allows, disposition],
  );
  console.log(JSON.stringify({ inserted: true, code, disposition, allowsDatasetAccess: allows }));
  await closePool();
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : "The permission was not inserted.");
  await closePool();
  process.exit(1);
});
