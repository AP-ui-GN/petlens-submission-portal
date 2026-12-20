import { getPool } from "@/server/db/pool";

export async function enqueueJob(kind: string, payload: Record<string, unknown>, runAfter = new Date()) {
  const result = await getPool().query<{ id: string }>(
    "INSERT INTO jobs (kind, payload, run_after) VALUES ($1, $2::jsonb, $3) RETURNING id",
    [kind, JSON.stringify(payload), runAfter.toISOString()],
  );
  return Number(result.rows[0]?.id);
}

export async function claimJobs(limit = 5) {
  const result = await getPool().query<{ id: string; kind: string; payload: Record<string, unknown>; attempts: number; max_attempts: number }>(
    `UPDATE jobs SET status = 'running', locked_at = now(), attempts = attempts + 1
     WHERE id IN (
       SELECT id FROM jobs
       WHERE status = 'queued' AND run_after <= now()
       ORDER BY id
       FOR UPDATE SKIP LOCKED
       LIMIT $1
     )
     RETURNING id, kind, payload, attempts, max_attempts`,
    [limit],
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    kind: row.kind,
    payload: row.payload,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
  }));
}

export async function recoverStuckJobs(olderThanMs = 15 * 60 * 1000) {
  await getPool().query(
    `UPDATE jobs
     SET status = 'queued', locked_at = NULL
     WHERE status = 'running' AND locked_at < now() - ($1 || ' milliseconds')::interval`,
    [String(olderThanMs)],
  );
}

export async function requeueFailedJob(id: number) {
  const result = await getPool().query(
    `UPDATE jobs SET status = 'queued', run_after = now(), locked_at = NULL, attempts = 0, finished_at = NULL
     WHERE id = $1 AND status = 'failed'
     RETURNING id`,
    [id],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function finishJob(id: number, error?: string) {
  if (!error) {
    await getPool().query("UPDATE jobs SET status = 'succeeded', finished_at = now(), last_error = NULL WHERE id = $1", [id]);
    return;
  }
  await getPool().query(
    `INSERT INTO job_attempts (job_id, attempt, error)
     SELECT id, attempts, $2 FROM jobs WHERE id = $1`,
    [id, error],
  );
  const current = await getPool().query<{ attempts: number; max_attempts: number }>(
    "SELECT attempts, max_attempts FROM jobs WHERE id = $1",
    [id],
  );
  const row = current.rows[0];
  if (row && row.attempts < row.max_attempts) {
    const delaySeconds = Math.min(60 * 30, 2 ** row.attempts);
    await getPool().query(
      `UPDATE jobs SET status = 'queued', last_error = $2, run_after = now() + ($3 || ' seconds')::interval, locked_at = NULL WHERE id = $1`,
      [id, error, String(delaySeconds)],
    );
    return;
  }
  await getPool().query("UPDATE jobs SET status = 'failed', last_error = $2, finished_at = now() WHERE id = $1", [id, error]);
}
