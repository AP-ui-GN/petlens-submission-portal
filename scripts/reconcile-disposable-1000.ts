import { loadLocalEnv } from "../src/server/env-file";
import { runDisposablePreflight } from "../src/server/google/disposable-preflight";
import { readGoogleConfig } from "../src/server/google/config";
import { requestAccessToken } from "../src/server/google/auth";
import { googleJson } from "../src/server/google/http";
import { syncInventoryTabs } from "../src/server/google/sheets-mirror";
import { getPool } from "../src/server/db/pool";

loadLocalEnv(".env.disposable.local");

const TARGETS = ["PL-2026-0013", "PL-2026-0015", "PL-2026-0016"];

async function main() {
  const preflight = await runDisposablePreflight();
  const config = readGoogleConfig();
  if (!config) throw new Error("Disposable Google config is incomplete.");
  await syncInventoryTabs(config, fetch, "PL-2026-0016");
  const token = await requestAccessToken(config, fetch);
  const sheet = await googleJson<{ values?: string[][] }>(
    fetch,
    `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}/values/${encodeURIComponent("VIDEO INVENTORY!A1:AK")}`,
    token,
  );
  const header = sheet.values?.[0] ?? [];
  const rows = (sheet.values ?? []).slice(1);
  const results = [];
  for (const submissionId of TARGETS) {
    const db = await getPool().query<{
      videos: number;
      drive_ids: number;
      hashes: number;
      probed: number;
      missing_probe: number;
    }>(
      `SELECT COUNT(*)::int AS videos,
              COUNT(DISTINCT so.provider_object_id)::int AS drive_ids,
              COUNT(so.sha256)::int AS hashes,
              COUNT(tech.video_id) FILTER (WHERE tech.status = 'succeeded')::int AS probed,
              COUNT(*) FILTER (WHERE tech.video_id IS NULL OR tech.status <> 'succeeded')::int AS missing_probe
       FROM videos v
       JOIN submissions s ON s.id = v.submission_id
       JOIN storage_objects so ON so.id = v.storage_object_id
       LEFT JOIN video_technical_metadata tech ON tech.video_id = v.id
       WHERE s.public_id = $1 AND v.deleted_at IS NULL AND so.status IN ('stored', 'verified')`,
      [submissionId],
    );
    const files = await getPool().query<{ provider_object_id: string; sha256: Buffer | null; size_bytes: string }>(
      `SELECT so.provider_object_id, so.sha256, so.size_bytes::text
       FROM videos v
       JOIN submissions s ON s.id = v.submission_id
       JOIN storage_objects so ON so.id = v.storage_object_id
       WHERE s.public_id = $1 AND so.provider_object_id IS NOT NULL`,
      [submissionId],
    );
    let driveFound = 0;
    let driveMissing = 0;
    let sizeMismatch = 0;
    for (const file of files.rows) {
      const meta = await googleJson<{ id?: string; size?: string; trashed?: boolean }>(
        fetch,
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.provider_object_id)}?fields=id,size,trashed`,
        token,
      );
      if (!meta.id || meta.trashed) driveMissing += 1;
      else {
        driveFound += 1;
        if (String(meta.size ?? "") !== file.size_bytes) sizeMismatch += 1;
      }
    }
    const sheetRows = rows.filter((row) => row[1] === submissionId);
    const sheetIds = new Set(sheetRows.map((row) => row[0]));
    const dbIds = await getPool().query<{ public_id: string }>(
      `SELECT v.public_id FROM videos v JOIN submissions s ON s.id = v.submission_id WHERE s.public_id = $1`,
      [submissionId],
    );
    results.push({
      submissionId,
      db: db.rows[0],
      driveFound,
      driveMissing,
      sizeMismatch,
      sheetRows: sheetRows.length,
      sheetIdsMatch: dbIds.rows.every((row) => sheetIds.has(row.public_id)),
      uniqueSheetIds: sheetIds.size,
    });
  }
  const jobs = await getPool().query("SELECT kind, status, COUNT(*)::int AS count FROM jobs GROUP BY 1, 2 ORDER BY 1, 2");
  const totals = await getPool().query<{ videos: number; sheet_ready: number }>(
    `SELECT COUNT(*)::int AS videos,
            COUNT(*) FILTER (WHERE so.status IN ('stored', 'verified'))::int AS sheet_ready
     FROM videos v
     JOIN submissions s ON s.id = v.submission_id
     JOIN storage_objects so ON so.id = v.storage_object_id
     WHERE s.intake_status = 'finalized' AND v.deleted_at IS NULL`,
  );
  console.log(JSON.stringify({
    preflight: { rootName: preflight.rootName, spreadsheetTitle: preflight.spreadsheetTitle },
    headerColumns: header.length,
    sheetVideoRows: rows.length,
    finalizedVideos: totals.rows[0],
    results,
    jobs: jobs.rows,
  }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "reconcile failed");
  process.exit(1);
});
