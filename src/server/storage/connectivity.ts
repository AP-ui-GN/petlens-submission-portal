import { missingStorageEnv, readObjectStoreConfig, storageReady } from "@/server/storage/config";
import { currentStorage } from "@/server/storage/runtime";
import { S3CompatibleStorage } from "@/server/storage/adapters/s3";

export async function verifyStorageConnectivity() {
  if (!storageReady()) {
    return { ok: false as const, status: "not-configured", missing: missingStorageEnv() };
  }
  const config = readObjectStoreConfig();
  if (config.provider === "local") {
    if (process.env.PETLENS_ENV === "production") {
      return { ok: false as const, status: "local-refused", missing: missingStorageEnv() };
    }
    return { ok: true as const, status: "local-development", missing: [] as string[] };
  }
  try {
    const storage = currentStorage();
    if (!(storage instanceof S3CompatibleStorage)) {
      return { ok: false as const, status: "unavailable", missing: [] as string[] };
    }
    await storage.checkConnectivity();
    return { ok: true as const, status: "operational", missing: [] as string[] };
  } catch {
    return { ok: false as const, status: "unreachable", missing: [] as string[] };
  }
}
