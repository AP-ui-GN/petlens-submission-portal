import { getPool } from "@/server/db/pool";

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
