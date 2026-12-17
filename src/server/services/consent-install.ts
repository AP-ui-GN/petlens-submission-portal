import { createHash } from "node:crypto";
import { getMigratePool } from "@/server/db/pool";

export const CONSENT_EXAMPLE_HEADER = "PETLENS CONSENT EXAMPLE — NOT APPROVED";

export function consentInstallProblem(label: string, body: string) {
  const name = label.trim();
  const text = body.replace(/^\uFEFF/, "").trim();
  if (!name) return "The version name is missing.";
  if (/^placeholder/i.test(name)) return "The version name must not start with placeholder.";
  if (/^example/i.test(name)) return "An example version name cannot be inserted.";
  if (text.length < 40) return "The consent file is too short to insert.";
  if (text.startsWith(CONSENT_EXAMPLE_HEADER)) return "The example consent file cannot be inserted.";
  if (/^placeholder\b/i.test(text)) return "Placeholder consent text cannot be inserted.";
  return null;
}

export async function insertConsentVersion(label: string, body: string) {
  const name = label.trim();
  const text = body.replace(/^\uFEFF/, "").trim();
  const problem = consentInstallProblem(name, text);
  if (problem) throw new Error(problem);
  const digest = createHash("sha256").update(text).digest();
  const client = await getMigratePool().connect();
  try {
    await client.query("BEGIN");
    const existingLabel = await client.query("SELECT id FROM consent_versions WHERE version_label = $1", [name]);
    if ((existingLabel.rowCount ?? 0) > 0) throw new Error("That consent version already exists. Nothing was changed.");
    const existingBody = await client.query("SELECT version_label FROM consent_versions WHERE body_sha256 = $1", [digest]);
    if ((existingBody.rowCount ?? 0) > 0) throw new Error("That consent text is already stored. Nothing was changed.");
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO consent_versions (version_label, body_text, body_sha256)
       VALUES ($1, $2, $3)
       RETURNING id::text`,
      [name, text, digest],
    );
    await client.query("COMMIT");
    return { id: inserted.rows[0]?.id ?? "", label: name, sha256: digest.toString("hex") };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
