import { createHash } from "node:crypto";
import { getPool } from "@/server/db/pool";
import { currentStorage } from "@/server/storage/runtime";
import { S3CompatibleStorage } from "@/server/storage/adapters/s3";
import { isHistoricalProvider } from "@/server/storage/download";

export type InventoryRow = {
  objectId: string;
  provider: string;
  sizeBytes: number | null;
  sha256: string | null;
  present: boolean;
  sizeMatches: boolean | null;
  checksumMatches: boolean | null;
};

export async function reconcileStorageInventory(options?: { verifyChecksums?: boolean }) {
  const rows = await getPool().query<{
    provider: string;
    provider_object_id: string | null;
    size_bytes: string | null;
    sha256: string | null;
  }>(
    `SELECT provider, provider_object_id, size_bytes::text, encode(sha256, 'hex') AS sha256
     FROM storage_objects
     WHERE provider_object_id IS NOT NULL
     ORDER BY id`,
  );
  const storage = currentStorage();
  const report: InventoryRow[] = [];
  for (const row of rows.rows) {
    if (!row.provider_object_id) continue;
    if (isHistoricalProvider(row.provider)) {
      report.push({
        objectId: row.provider_object_id,
        provider: row.provider,
        sizeBytes: row.size_bytes ? Number(row.size_bytes) : null,
        sha256: row.sha256,
        present: false,
        sizeMatches: null,
        checksumMatches: null,
      });
      continue;
    }
    const info = await storage.stat({ provider: row.provider || storage.name, id: row.provider_object_id });
    let checksumMatches: boolean | null = null;
    if (options?.verifyChecksums && info && row.sha256) {
      const body = await readAll(await storage.openRead({ provider: row.provider || storage.name, id: row.provider_object_id }));
      checksumMatches = createHash("sha256").update(body).digest("hex") === row.sha256;
    }
    report.push({
      objectId: row.provider_object_id,
      provider: row.provider,
      sizeBytes: row.size_bytes ? Number(row.size_bytes) : null,
      sha256: row.sha256,
      present: Boolean(info),
      sizeMatches: info && row.size_bytes ? info.size === Number(row.size_bytes) : null,
      checksumMatches,
    });
  }
  const missing = report.filter((row) => !isHistoricalProvider(row.provider) && !row.present);
  const historical = report.filter((row) => isHistoricalProvider(row.provider));
  let orphans: string[] = [];
  if (storage instanceof S3CompatibleStorage) {
    const listed = await storage.listObjects("");
    const known = new Set(report.map((row) => row.objectId));
    orphans = listed.map((item) => item.ref.id).filter((key) => !key.startsWith("connectivity-tests/") && !known.has(key));
  }
  return {
    checked: report.length,
    missing: missing.length,
    historical: historical.length,
    orphans: orphans.length,
    rows: report,
    missingKeys: missing.map((row) => row.objectId),
    orphanKeys: orphans,
  };
}

async function readAll(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  while (true) {
    const piece = await reader.read();
    if (piece.done) break;
    chunks.push(Buffer.from(piece.value));
  }
  return Buffer.concat(chunks);
}
