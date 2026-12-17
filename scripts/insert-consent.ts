import { readFileSync } from "node:fs";
import { closePool } from "../src/server/db/pool";
import { insertConsentVersion } from "../src/server/services/consent-install";

async function main() {
  const file = process.env.CONSENT_FILE?.trim();
  const label = process.env.CONSENT_LABEL?.trim();
  if (!file || !label) {
    throw new Error("Set CONSENT_FILE to the approved wording file and CONSENT_LABEL to a new version name.");
  }
  const body = readFileSync(file, "utf8");
  const inserted = await insertConsentVersion(label, body);
  console.log(JSON.stringify({ inserted: true, id: inserted.id, label: inserted.label, sha256: inserted.sha256 }));
  await closePool();
}

main().catch(async (error) => {
  console.error(safeMessage(error));
  await closePool();
  process.exit(1);
});

function safeMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "Consent was not inserted.";
  return message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]");
}
