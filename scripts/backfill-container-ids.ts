import { closePool, getPool } from "../src/server/db/pool";

const MATCH = `
  SELECT objects.id AS object_id, containers.id AS container_id
  FROM storage_objects objects
  JOIN upload_sessions sessions ON sessions.storage_object_id = objects.id
  JOIN storage_containers containers ON containers.submission_id = sessions.submission_id
    AND containers.kind = CASE sessions.kind
      WHEN 'document' THEN 'documents'
      WHEN 'archive' THEN 'dataset'
      ELSE 'videos'
    END
  WHERE objects.container_id IS NULL
    AND objects.provider_object_id IS NOT NULL
`;

async function main() {
  const preview = await getPool().query<{ object_id: string; container_id: string }>(MATCH);
  const apply = process.env.BACKFILL_APPLY === "1";
  if (!apply) {
    console.log(JSON.stringify({ mode: "dry-run", matches: preview.rowCount ?? preview.rows.length, updated: 0 }));
    await closePool();
    return;
  }
  const updated = await getPool().query(
    `UPDATE storage_objects objects
     SET container_id = matches.container_id
     FROM (${MATCH}) matches
     WHERE objects.id = matches.object_id
       AND objects.container_id IS NULL`,
  );
  console.log(JSON.stringify({ mode: "apply", matches: preview.rowCount ?? preview.rows.length, updated: updated.rowCount ?? 0 }));
  await closePool();
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : "The backfill did not run.");
  await closePool();
  process.exit(1);
});
