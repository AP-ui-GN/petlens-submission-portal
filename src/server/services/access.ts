import { getPool } from "@/server/db/pool";
import { roleAllows, type AdminRole } from "@/server/auth/admin";
import { datasetVideoAllowed, readDownloadToken } from "@/server/services/exports";

export async function grantAllows(userId: number, video: { submission_public_id: string; dog_public_id: string | null }) {
  const grants = await getPool().query<{ scope_type: string; scope_id: string | null }>(
    `SELECT scope_type, scope_id FROM access_grants
     WHERE user_id = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`,
    [userId],
  );
  return grants.rows.some(
    (grant) =>
      grant.scope_type === "all_approved" ||
      (grant.scope_type === "submission" && grant.scope_id === video.submission_public_id) ||
      (grant.scope_type === "dog" && grant.scope_id != null && grant.scope_id === video.dog_public_id),
  );
}

export async function revokeGrant(id: number) {
  await getPool().query("UPDATE access_grants SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL", [id]);
}

export async function authorizeFileRequest(token: string) {
  const payload = readDownloadToken(token);
  if (!payload) return { ok: false as const, status: 403, message: "The download link is not valid." };
  const match = /^token:(\d+)$/.exec(payload.principal);
  if (!match) return { ok: false as const, status: 403, message: "The download link is not valid." };
  const result = await getPool().query<{
    revoked_at: Date | null;
    expires_at: Date;
    status: string;
    role: AdminRole;
    user_id: string;
  }>(
    `SELECT t.revoked_at, t.expires_at, u.status, u.role, t.user_id::text
     FROM api_tokens t JOIN admin_users u ON u.id = t.user_id WHERE t.id = $1`,
    [Number(match[1])],
  );
  const tokenRow = result.rows[0];
  if (!tokenRow || tokenRow.revoked_at || new Date(tokenRow.expires_at).getTime() <= Date.now() || tokenRow.status !== "active") {
    return { ok: false as const, status: 401, message: "This download is no longer authorized." };
  }
  if (!roleAllows(tokenRow.role, "download")) {
    return { ok: false as const, status: 403, message: "Not allowed." };
  }
  if (tokenRow.role === "dataset_user") {
    const video = await datasetVideoAllowed(payload.videoPublicId, {});
    if (!video || !(await grantAllows(Number(tokenRow.user_id), video))) {
      return { ok: false as const, status: 404, message: "The file is not available." };
    }
  }
  return { ok: true as const, payload, userId: Number(tokenRow.user_id), role: tokenRow.role };
}
