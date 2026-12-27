import { LocalFsStorage } from "@/server/storage/adapters/local-fs";
import { S3CompatibleStorage } from "@/server/storage/adapters/s3";
import { readObjectStoreConfig, storageReady, STORAGE_NOT_CONFIGURED } from "@/server/storage/config";
import type { StorageProvider } from "@/server/storage/provider";

let cached: StorageProvider | null = null;
let cachedKey = "";

export function currentStorage(): StorageProvider {
  if (!storageReady()) throw new Error(STORAGE_NOT_CONFIGURED);
  const config = readObjectStoreConfig();
  if (process.env.PETLENS_ENV === "production" && config.provider === "local") {
    throw new Error(STORAGE_NOT_CONFIGURED);
  }
  const key = JSON.stringify({ provider: config.provider, bucket: config.bucket, root: config.localRoot, endpoint: config.endpoint });
  if (cached && cachedKey === key) return cached;
  cached = config.provider === "local" ? new LocalFsStorage(config.localRoot) : new S3CompatibleStorage(config);
  cachedKey = key;
  return cached;
}

export function storageProviderName() {
  return readObjectStoreConfig().provider;
}

export function resetStorageRuntime() {
  cached = null;
  cachedKey = "";
}
