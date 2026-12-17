const PRODUCTION_REQUIRED = ["DATABASE_URL", "DATABASE_MIGRATE_URL", "PETLENS_DATA_KEY"] as const;

export const GOOGLE_ENV_NAMES = [
  "GOOGLE_OAUTH_CLIENT_ID",
  "GOOGLE_OAUTH_CLIENT_SECRET",
  "GOOGLE_OAUTH_REFRESH_TOKEN",
  "GOOGLE_SHEET_ID",
  "GOOGLE_DATASET_ROOT_FOLDER_ID",
  "GOOGLE_INCOMING_FOLDER_ID",
  "GOOGLE_APPROVED_FOLDER_ID",
  "GOOGLE_REJECTED_FOLDER_ID",
] as const;

export function missingGoogleEnv(env: NodeJS.ProcessEnv = process.env) {
  return GOOGLE_ENV_NAMES.filter((name) => !env[name]?.trim());
}

export function validateRuntimeEnv(env: NodeJS.ProcessEnv = process.env) {
  if (env.PETLENS_ENV !== "production") return { ok: true, missing: [] as string[] };
  const missing = PRODUCTION_REQUIRED.filter((key) => !env[key]?.trim());
  return { ok: missing.length === 0, missing: [...missing] };
}
