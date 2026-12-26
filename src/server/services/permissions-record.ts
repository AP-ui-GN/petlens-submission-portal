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
