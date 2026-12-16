import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { getMigratePool } from "@/server/db/pool";
import { log } from "@/server/log";

export async function migrate(directory = path.join(process.cwd(), "migrations")) {
  const pool = getMigratePool();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const files = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
  for (const filename of files) {
    const sql = await readFile(path.join(directory, filename), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const existing = await pool.query("SELECT checksum FROM schema_migrations WHERE filename = $1", [filename]);
    if (existing.rowCount) {
      if (existing.rows[0].checksum !== checksum) {
        throw new Error(`Migration ${filename} changed after it was applied.`);
      }
      continue;
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(814201)");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)", [filename, checksum]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  if (process.env.PETLENS_ENV !== "production") {
    await pool.query("ALTER ROLE petlens_app WITH LOGIN PASSWORD 'petlens_app'");
  }
}

if (process.argv[1]?.endsWith("migrate.ts")) {
  migrate()
    .then(() => process.exit(0))
    .catch((error) => {
      log("error", "migrate.failed", { error: error instanceof Error ? error.message : "migration failed" });
      process.exit(1);
    });
}
