export const STORAGE_ENV_NAMES = [
  "PETLENS_R2_ACCOUNT_ID",
  "PETLENS_R2_ACCESS_KEY_ID",
  "PETLENS_R2_SECRET_ACCESS_KEY",
  "PETLENS_R2_BUCKET",
] as const;

export type ObjectStoreConfig = {
  provider: "r2" | "s3" | "local";
  endpoint?: string;
  region: string;
  bucket: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  localRoot: string;
};

export function missingStorageEnv(env: NodeJS.ProcessEnv = process.env) {
  return STORAGE_ENV_NAMES.filter((name) => !env[name]?.trim());
}

export function readStorageQuotaBytes(env: NodeJS.ProcessEnv = process.env) {
  const raw = env.PETLENS_STORAGE_QUOTA_BYTES?.trim() ?? "";
  if (!raw) return 10 * 1024 * 1024 * 1024;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return 10 * 1024 * 1024 * 1024;
  return Math.floor(value);
}

export function readObjectStoreConfig(env: NodeJS.ProcessEnv = process.env): ObjectStoreConfig {
  const localRoot = env.PETLENS_LOCAL_STORAGE_ROOT?.trim() || "/tmp/petlens-objects";
  const missing = missingStorageEnv(env);
  if (missing.length === 0) {
    const accountId = env.PETLENS_R2_ACCOUNT_ID!.trim();
    return {
      provider: "r2",
      endpoint: env.PETLENS_S3_ENDPOINT?.trim() || `https://${accountId}.r2.cloudflarestorage.com`,
      region: env.PETLENS_S3_REGION?.trim() || "auto",
      bucket: env.PETLENS_R2_BUCKET!.trim(),
      accessKeyId: env.PETLENS_R2_ACCESS_KEY_ID!.trim(),
      secretAccessKey: env.PETLENS_R2_SECRET_ACCESS_KEY!.trim(),
      localRoot,
    };
  }
  if (env.PETLENS_S3_ENDPOINT?.trim() && env.PETLENS_S3_BUCKET?.trim() && env.PETLENS_S3_ACCESS_KEY_ID?.trim() && env.PETLENS_S3_SECRET_ACCESS_KEY?.trim()) {
    return {
      provider: "s3",
      endpoint: env.PETLENS_S3_ENDPOINT.trim(),
      region: env.PETLENS_S3_REGION?.trim() || "us-east-1",
      bucket: env.PETLENS_S3_BUCKET.trim(),
      accessKeyId: env.PETLENS_S3_ACCESS_KEY_ID.trim(),
      secretAccessKey: env.PETLENS_S3_SECRET_ACCESS_KEY.trim(),
      localRoot,
    };
  }
  if (env.PETLENS_ENV === "production") {
    throw new Error(STORAGE_NOT_CONFIGURED);
  }
  return { provider: "local", region: "local", bucket: "local", localRoot };
}

export function storageReady(env: NodeJS.ProcessEnv = process.env) {
  if (env.PETLENS_ENV === "production") return missingStorageEnv(env).length === 0;
  return true;
}

export function readMultipartPartSize(env: NodeJS.ProcessEnv = process.env) {
  const raw = Number(env.PETLENS_MULTIPART_PART_SIZE_BYTES ?? 8 * 1024 * 1024);
  if (!Number.isFinite(raw) || raw < 5 * 1024 * 1024) return 8 * 1024 * 1024;
  return Math.floor(raw);
}

export function readUploadConcurrency(env: NodeJS.ProcessEnv = process.env) {
  const raw = Number(env.PETLENS_MAX_CONCURRENT_UPLOADS ?? 2);
  if (!Number.isFinite(raw) || raw < 1) return 2;
  return Math.min(8, Math.floor(raw));
}

export const STORAGE_NOT_CONFIGURED =
  "Object storage is not configured. Nothing was saved.";
