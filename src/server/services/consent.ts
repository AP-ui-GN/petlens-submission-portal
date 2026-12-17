import { getPool } from "@/server/db/pool";
import { permissionsConfigured } from "@/server/services/permissions";

export type ConsentVersion = {
  id: number;
  versionLabel: string;
  bodyText: string;
  bodySha256: string;
  productionBlocked: boolean;
};

export async function currentConsentVersion(): Promise<ConsentVersion | null> {
  const result = await getPool().query<{ id: string; version_label: string; body_text: string; body_sha256: string }>(
    `SELECT id, version_label, body_text, encode(body_sha256, 'hex') AS body_sha256
     FROM consent_versions
     WHERE retired_at IS NULL
     ORDER BY (version_label LIKE 'placeholder%') ASC, id DESC
     LIMIT 1`,
  );
  const row = result.rows[0];
  if (!row) return null;
  const productionBlocked = row.version_label.startsWith("placeholder");
  return {
    id: Number(row.id),
    versionLabel: row.version_label,
    bodyText: row.body_text,
    bodySha256: row.body_sha256,
    productionBlocked,
  };
}

export function consentBlockedInProduction(version: ConsentVersion) {
  return process.env.PETLENS_ENV === "production" && version.productionBlocked;
}

/** Production create fails until PetLens has supplied consent wording and permission codes. Development and tests do not. */
export async function productionIntakeBlock() {
  if (process.env.PETLENS_ENV !== "production") return null;
  const consent = await currentConsentVersion();
  if (!consent) return "Consent text has not been approved. Nothing was saved.";
  if (consentBlockedInProduction(consent)) return "Consent text has not been approved for production. Nothing was saved.";
  if (!(await permissionsConfigured())) return "Usage permissions have not been configured. Nothing was saved.";
  return null;
}
