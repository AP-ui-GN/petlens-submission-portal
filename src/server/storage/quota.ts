import { getPool } from "@/server/db/pool";
import { StorageQuotaExceeded } from "@/server/errors";
import { readStorageQuotaBytes } from "@/server/storage/config";

export async function storedByteCount() {
  const result = await getPool().query<{ bytes: string }>(
    `SELECT COALESCE(SUM(size_bytes), 0)::text AS bytes
     FROM storage_objects
     WHERE status IN ('stored', 'verified')`,
  );
  return Number(result.rows[0]?.bytes ?? 0);
}

export async function reservedByteCount() {
  const result = await getPool().query<{ bytes: string }>(
    `SELECT COALESCE(SUM(planned_size), 0)::text AS bytes
     FROM upload_sessions
     WHERE status IN ('reserved', 'uploading', 'finalizing')`,
  );
  return Number(result.rows[0]?.bytes ?? 0);
}

export async function storageUsage() {
  const quotaBytes = readStorageQuotaBytes();
  const storedBytes = await storedByteCount();
  const reservedBytes = await reservedByteCount();
  return {
    quotaBytes,
    storedBytes,
    reservedBytes,
    remainingBytes: Math.max(0, quotaBytes - storedBytes - reservedBytes),
    acceptingUploads: storedBytes + reservedBytes < quotaBytes,
  };
}

export async function assertStorageCapacity(additionalBytes: number) {
  const usage = await storageUsage();
  if (usage.storedBytes + usage.reservedBytes + additionalBytes > usage.quotaBytes) {
    throw new StorageQuotaExceeded();
  }
  return usage;
}
