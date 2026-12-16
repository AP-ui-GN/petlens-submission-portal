import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { closePool, getMigratePool } from "../src/server/db/pool";

async function main() {
  const file = process.env.CONSENT_FILE?.trim();
  const label = process.env.CONSENT_LABEL?.trim();
  if (!file || !label) {
    throw new Error("Set CONSENT_FILE to the approved wording file and CONSENT_LABEL to a new version name.");
  }
  if (label.startsWith("placeholder")) throw new Error("The version name must not start with placeholder.");
  const body = readFileSync(file, "utf8").trim();
  if (body.length < 40) throw new Error("The consent file is too short to insert.");
  const digest = createHash("sha256").update(body).digest();
  const inserted = await getMigratePool().query<{ id: string }>(
    `INSERT INTO consent_versions (version_label, body_text, body_sha256)
     VALUES ($1, $2, $3)
     RETURNING id::text`,
    [label, body, digest],
  );
  console.log(JSON.stringify({ inserted: true, id: inserted.rows[0]?.id, sha256: digest.toString("hex") }));
  await closePool();
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : "Consent was not inserted.");
  await closePool();
  process.exit(1);
});
