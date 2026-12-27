const PRODUCTION_REQUIRED = [
  "DATABASE_URL",
  "DATABASE_MIGRATE_URL",
  "PETLENS_DATA_KEY",
  "PETLENS_R2_ACCOUNT_ID",
  "PETLENS_R2_ACCESS_KEY_ID",
  "PETLENS_R2_SECRET_ACCESS_KEY",
  "PETLENS_R2_BUCKET",
] as const;
const PRODUCTION_FORBIDDEN = ["PETLENS_SKIP_DRIVE", "PETLENS_ADMIN_DEV_LOGIN"] as const;

/** @deprecated Google storage is no longer used. Kept so older scripts fail closed instead of calling Google. */
export function missingGoogleEnv(_env: NodeJS.ProcessEnv = process.env) {
  return ["GOOGLE_STORAGE_REMOVED"];
}

export function validateRuntimeEnv(env: NodeJS.ProcessEnv = process.env) {
  if (env.PETLENS_ENV !== "production") return { ok: true, missing: [] as string[], forbidden: [] as string[] };
  const missing = PRODUCTION_REQUIRED.filter((key) => !env[key]?.trim());
  const dataKey = env.PETLENS_DATA_KEY?.trim() ?? "";
  if (dataKey && !/^[0-9a-fA-F]{64}$/.test(dataKey) && !missing.includes("PETLENS_DATA_KEY")) {
    missing.push("PETLENS_DATA_KEY");
  }
  const forbidden = PRODUCTION_FORBIDDEN.filter((key) => env[key] === "1");
  return { ok: missing.length === 0 && forbidden.length === 0, missing, forbidden };
}

/** Production processes refuse to start when required secrets are missing or development bypasses are set. */
export function assertProductionRuntime(env: NodeJS.ProcessEnv = process.env) {
  const result = validateRuntimeEnv(env);
  if (result.ok) return result;
  const parts = [
    result.missing.length > 0 ? `missing ${result.missing.join(", ")}` : "",
    result.forbidden.length > 0 ? `refusing ${result.forbidden.join(", ")}` : "",
  ].filter(Boolean);
  throw new Error(`Production configuration is incomplete: ${parts.join("; ")}.`);
}
