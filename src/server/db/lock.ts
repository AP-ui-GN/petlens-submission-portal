import { getPool } from "@/server/db/pool";

/** Holds a session advisory lock on one pooled connection until the work finishes. */
export async function withSessionLock<T>(lockId: number, work: () => Promise<T>) {
  const client = await getPool().connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [lockId]);
    try {
      return await work();
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [lockId]);
    }
  } finally {
    client.release();
  }
}
