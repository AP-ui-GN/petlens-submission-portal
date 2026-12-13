import { Pool } from "pg";

let pool: Pool | null = null;

export function databaseUrl() {
  const configured = process.env.DATABASE_URL?.trim();
  if (configured) return configured;
  if (process.env.PETLENS_ENV === "production") throw new Error("DATABASE_URL is required");
  return "postgres://postgres:postgres@127.0.0.1:5432/petlens";
}

export function getPool() {
  if (!pool) pool = new Pool({ connectionString: databaseUrl() });
  return pool;
}

export async function closePool() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
