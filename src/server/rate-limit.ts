const hits = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()) {
  const recent = (hits.get(key) ?? []).filter((time) => now - time < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

export function resetRateLimitForTests() {
  hits.clear();
}

export function configuredLimit(name: string, fallback: number) {
  const parsed = Number(process.env[name]);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.floor(parsed);
}

export async function enforceRateLimit(key: string, limit: number, windowMs: number) {
  if (process.env.PETLENS_ENV === "production") return postgresRateLimit(key, limit, windowMs);
  return rateLimit(key, limit, windowMs);
}

async function postgresRateLimit(key: string, limit: number, windowMs: number) {
  const { getPool } = await import("@/server/db/pool");
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM rate_limit_hits WHERE bucket = $1 AND hit_at < now() - ($2 || ' milliseconds')::interval", [key, String(windowMs)]);
    const count = await client.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM rate_limit_hits WHERE bucket = $1", [key]);
    if (Number(count.rows[0]?.count ?? 0) >= limit) {
      await client.query("COMMIT");
      return false;
    }
    await client.query("INSERT INTO rate_limit_hits (bucket) VALUES ($1)", [key]);
    await client.query("COMMIT");
    return true;
  } catch {
    await client.query("ROLLBACK");
    return false;
  } finally {
    client.release();
  }
}

export { originAllowed } from "@/server/security/origin";
