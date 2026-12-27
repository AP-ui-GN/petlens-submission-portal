import { getPool } from "@/server/db/pool";

const SCOPES = new Set(["all_approved", "submission", "dog"]);

export async function createDatasetShare(input: {
  email: string;
  scopeType: string;
  scopeId?: string;
  adminId: number;
}) {
  const email = input.email.trim().toLowerCase();
  if (!email.includes("@")) throw new Error("Enter the researcher email.");
  if (!SCOPES.has(input.scopeType)) throw new Error("Choose a share scope.");
  if (input.scopeType !== "all_approved" && !input.scopeId?.trim()) {
    throw new Error("Enter the submission or dog id to share.");
  }
  const account = await getPool().query<{ id: string }>(
    "SELECT id::text FROM portal_accounts WHERE email = $1 AND status = 'active'",
    [email],
  );
  if (!account.rows[0]) throw new Error("That researcher does not have a PetLens account.");
  const inserted = await getPool().query<{ id: string }>(
    `INSERT INTO dataset_shares (portal_account_id, scope_type, scope_id, created_by)
     VALUES ($1, $2, $3, $4)
     RETURNING id::text`,
    [account.rows[0].id, input.scopeType, input.scopeType === "all_approved" ? null : input.scopeId?.trim(), input.adminId],
  );
  await getPool().query(
    `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, after)
     VALUES ('admin', $1, 'dataset.share', 'dataset_share', $2, $3::jsonb)`,
    [String(input.adminId), inserted.rows[0]?.id, JSON.stringify({ email, scopeType: input.scopeType, scopeId: input.scopeId ?? null })],
  );
  return { shareId: inserted.rows[0]?.id };
}

export async function revokeDatasetShare(shareId: number, adminId: number) {
  await getPool().query("UPDATE dataset_shares SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL", [shareId]);
  await getPool().query(
    `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id)
     VALUES ('admin', $1, 'dataset.share_revoke', 'dataset_share', $2)`,
    [String(adminId), String(shareId)],
  );
}

export async function listDatasetShares() {
  const result = await getPool().query(
    `SELECT sh.id::text, a.email::text AS email, sh.scope_type, sh.scope_id, sh.created_at, sh.revoked_at
     FROM dataset_shares sh
     JOIN portal_accounts a ON a.id = sh.portal_account_id
     ORDER BY sh.id DESC
     LIMIT 100`,
  );
  return result.rows;
}

export async function portalShareAllows(accountId: number, file: { submissionId: string; dogId?: string | null; approved: boolean }) {
  if (!file.approved) return false;
  const shares = await getPool().query<{ scope_type: string; scope_id: string | null }>(
    `SELECT scope_type, scope_id FROM dataset_shares
     WHERE portal_account_id = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`,
    [accountId],
  );
  return shares.rows.some(
    (share) =>
      share.scope_type === "all_approved" ||
      (share.scope_type === "submission" && share.scope_id === file.submissionId) ||
      (share.scope_type === "dog" && share.scope_id != null && share.scope_id === file.dogId),
  );
}
