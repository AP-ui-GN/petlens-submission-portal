import { getPool } from "@/server/db/pool";

/** Portal-owned row keys. A key in this set is never treated as a foreign spreadsheet row. */
export async function portalOwnedKeys(tab: string): Promise<Set<string>> {
  if (tab === "VIDEO INVENTORY") return column("SELECT public_id AS id FROM videos");
  if (tab === "DOCUMENT INVENTORY") return column("SELECT public_id AS id FROM documents");
  if (tab === "DOG INVENTORY") return column("SELECT public_id AS id FROM dogs");
  if (tab === "ARCHIVE INVENTORY") return column("SELECT id::text AS id FROM archives");
  if (tab === "DOG ENTRIES" || tab === "DOG DATA") {
    return column(
      `SELECT dogs.public_id || '|' || s.public_id AS id
       FROM dog_entries entries
       JOIN dogs ON dogs.id = entries.dog_id
       JOIN submissions s ON s.id = entries.submission_id`,
    );
  }
  if (tab === "SUBMISSIONS" || tab === "OWNER DATA" || tab === "CONSENT" || tab === "BATCH SUBMISSIONS") {
    return column("SELECT public_id AS id FROM submissions");
  }
  return new Set();
}

async function column(sql: string) {
  const rows = await getPool().query<{ id: string }>(sql);
  return new Set(rows.rows.map((row) => row.id));
}
