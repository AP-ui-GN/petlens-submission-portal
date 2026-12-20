import type { PoolClient } from "pg";
import { getPool } from "@/server/db/pool";

const PERMISSION_KEYS = ["research", "ai_development", "ai_training", "testing", "publication"] as const;

type Queryable = Pick<PoolClient, "query">;

export async function recordUnprovidedPermissions(submissionId: number, db: Queryable = getPool()) {
  for (const key of PERMISSION_KEYS) {
    await db.query(
      `INSERT INTO submission_permission_answers (submission_id, permission_key, status)
       VALUES ($1, $2, 'not_provided')
       ON CONFLICT (submission_id, permission_key) DO NOTHING`,
      [submissionId, key],
    );
  }
}

export async function enqueueSheetSync(submissionPublicId: string, db: Queryable = getPool()) {
  const existing = await db.query(
    `SELECT id FROM jobs
     WHERE kind = 'sheets.sync' AND status = 'queued' AND payload->>'submissionId' = $1
     LIMIT 1`,
    [submissionPublicId],
  );
  if (existing.rowCount) return;
  await db.query(
    `INSERT INTO jobs (kind, payload, run_after) VALUES ('sheets.sync', $1::jsonb, now())`,
    [JSON.stringify({ submissionId: submissionPublicId })],
  );
}

export async function enqueueSheetSyncIfFinalized(submissionInternalId: number, db: Queryable = getPool()) {
  const submission = await db.query<{ public_id: string }>(
    "SELECT public_id FROM submissions WHERE id = $1 AND intake_status = 'finalized'",
    [submissionInternalId],
  );
  if (!submission.rows[0]?.public_id) return;
  await markSubmissionSyncPending(submissionInternalId, db);
  await enqueueSheetSync(submission.rows[0].public_id, db);
}

export async function markSubmissionSyncPending(submissionInternalId: number, db: Queryable = getPool()) {
  await db.query(
    `INSERT INTO sheet_sync_state (entity_type, entity_id, tab, status, desired_version)
     VALUES ('submission', $1, 'SUBMISSIONS', 'pending', 1)
     ON CONFLICT (entity_type, entity_id, tab)
     DO UPDATE SET status = 'pending', desired_version = sheet_sync_state.desired_version + 1, last_error = NULL`,
    [submissionInternalId],
  );
}
