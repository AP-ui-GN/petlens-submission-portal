import { randomBytes } from "node:crypto";
import { getPool } from "@/server/db/pool";

export const JOB_LEASE_MS = 2 * 60 * 1000;
export const JOB_LEASE_RENEW_MS = 20 * 1000;

export type ClaimedJob = {
  id: number;
  kind: string;
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
  leaseOwner: string;
};

export function newLeaseOwner() {
  return randomBytes(16).toString("hex");
}

export async function enqueueJob(kind: string, payload: Record<string, unknown>, runAfter = new Date()) {
  const result = await getPool().query<{ id: string }>(
    "INSERT INTO jobs (kind, payload, run_after) VALUES ($1, $2::jsonb, $3) RETURNING id",
    [kind, JSON.stringify(payload), runAfter.toISOString()],
  );
  return Number(result.rows[0]?.id);
}

export async function claimJobs(limit = 1, leaseOwner = newLeaseOwner()) {
  const result = await getPool().query<{
    id: string;
    kind: string;
    payload: Record<string, unknown>;
    attempts: number;
    max_attempts: number;
    lease_owner: string;
  }>(
    `UPDATE jobs
     SET status = 'running',
         locked_at = now(),
         attempts = attempts + 1,
         lease_owner = $2,
         lease_expires_at = now() + ($3 || ' milliseconds')::interval
     WHERE id IN (
       SELECT id FROM jobs
       WHERE status = 'queued' AND run_after <= now()
       ORDER BY CASE kind
         WHEN 'archive.extract' THEN 0
         WHEN 'video.analyze' THEN 3
         ELSE 2
       END, id
       FOR UPDATE SKIP LOCKED
       LIMIT $1
     )
     RETURNING id, kind, payload, attempts, max_attempts, lease_owner`,
    [limit, leaseOwner, String(JOB_LEASE_MS)],
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    kind: row.kind,
    payload: row.payload,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    leaseOwner: row.lease_owner,
  }));
}

export async function renewJobLease(id: number, leaseOwner: string) {
  const result = await getPool().query(
    `UPDATE jobs
     SET locked_at = now(),
         lease_expires_at = now() + ($3 || ' milliseconds')::interval
     WHERE id = $1 AND status = 'running' AND lease_owner = $2
     RETURNING id`,
    [id, leaseOwner, String(JOB_LEASE_MS)],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function recoverStuckJobs() {
  await getPool().query(
    `UPDATE jobs
     SET status = 'queued', locked_at = NULL, lease_owner = NULL, lease_expires_at = NULL
     WHERE status = 'running'
       AND (
         (lease_expires_at IS NOT NULL AND lease_expires_at < now())
         OR (lease_expires_at IS NULL AND locked_at < now() - interval '15 minutes')
       )`,
  );
}

export async function requeueFailedJob(id: number) {
  const result = await getPool().query(
    `UPDATE jobs
     SET status = 'queued', run_after = now(), locked_at = NULL, attempts = 0, finished_at = NULL,
         lease_owner = NULL, lease_expires_at = NULL
     WHERE id = $1 AND status = 'failed'
     RETURNING id`,
    [id],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function finishJob(id: number, leaseOwner: string, error?: string) {
  if (!error) {
    const result = await getPool().query(
      `UPDATE jobs
       SET status = 'succeeded', finished_at = now(), last_error = NULL, locked_at = NULL,
           lease_owner = NULL, lease_expires_at = NULL
       WHERE id = $1 AND status = 'running' AND lease_owner = $2
       RETURNING id`,
      [id, leaseOwner],
    );
    return (result.rowCount ?? 0) > 0;
  }
  const owned = await getPool().query<{ attempts: number; max_attempts: number }>(
    `SELECT attempts, max_attempts FROM jobs
     WHERE id = $1 AND status = 'running' AND lease_owner = $2`,
    [id, leaseOwner],
  );
  const row = owned.rows[0];
  if (!row) return false;
  await getPool().query(
    `INSERT INTO job_attempts (job_id, attempt, error)
     SELECT id, attempts, $3 FROM jobs WHERE id = $1 AND status = 'running' AND lease_owner = $2`,
    [id, leaseOwner, error],
  );
  if (row.attempts < row.max_attempts) {
    const delaySeconds = Math.min(60 * 30, 2 ** row.attempts);
    const result = await getPool().query(
      `UPDATE jobs
       SET status = 'queued', last_error = $3, run_after = now() + ($4 || ' seconds')::interval,
           locked_at = NULL, lease_owner = NULL, lease_expires_at = NULL
       WHERE id = $1 AND status = 'running' AND lease_owner = $2
       RETURNING id`,
      [id, leaseOwner, error, String(delaySeconds)],
    );
    return (result.rowCount ?? 0) > 0;
  }
  const result = await getPool().query(
    `UPDATE jobs
     SET status = 'failed', last_error = $3, finished_at = now(), locked_at = NULL,
         lease_owner = NULL, lease_expires_at = NULL
     WHERE id = $1 AND status = 'running' AND lease_owner = $2
     RETURNING id`,
    [id, leaseOwner, error],
  );
  return (result.rowCount ?? 0) > 0;
}
