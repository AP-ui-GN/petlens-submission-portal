const PRODUCTION_REQUIRED = ["DATABASE_URL", "DATABASE_MIGRATE_URL", "PETLENS_DATA_KEY"] as const;
const PRODUCTION_FORBIDDEN = ["PETLENS_SKIP_DRIVE", "PETLENS_ADMIN_DEV_LOGIN"] as const;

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
  if (env.PETLENS_ENV !== "production") return { ok: true, missing: [] as string[], forbidden: [] as string[] };
  const missing = [
    ...PRODUCTION_REQUIRED.filter((key) => !env[key]?.trim()),
    ...missingGoogleEnv(env),
  ];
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
