const PRODUCTION_REQUIRED = ["DATABASE_URL", "DATABASE_MIGRATE_URL", "PETLENS_DATA_KEY"] as const;

export function validateRuntimeEnv(env: NodeJS.ProcessEnv = process.env) {
  if (env.PETLENS_ENV !== "production") return { ok: true, missing: [] as string[] };
  const missing = PRODUCTION_REQUIRED.filter((key) => !env[key]?.trim());
  return { ok: missing.length === 0, missing: [...missing] };
}
