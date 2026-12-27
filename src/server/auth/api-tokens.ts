import { getPool } from "@/server/db/pool";
import { newSecretToken, tokenMatches } from "@/server/security/token";
import { roleAllows, type AdminRole } from "@/server/auth/admin";

const DEFAULT_DAYS = 90;

export async function createApiToken(input: { actorUserId?: number; userId: number; name: string; scopes: string[]; days?: number }) {
  const actorId = input.actorUserId ?? input.userId;
  const actor = await getPool().query<{ role: AdminRole; status: string }>("SELECT role, status FROM admin_users WHERE id = $1", [actorId]);
  if (actor.rows[0]?.role !== "owner" || actor.rows[0]?.status !== "active") throw new Error("Only an owner can create tokens.");
  const user = await getPool().query<{ role: AdminRole; status: string }>("SELECT role, status FROM admin_users WHERE id = $1", [input.userId]);
  const role = user.rows[0];
  if (!role || role.status !== "active") throw new Error("This account is not allowed.");
  for (const scope of input.scopes) {
    if (!scopeAllows(role.role, input.scopes, scope)) throw new Error("This token asks for a permission the account does not have.");
  }
  const issued = newSecretToken();
  const days = input.days ?? DEFAULT_DAYS;
  const expires = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  const prefix = issued.token.slice(0, 8);
  const inserted = await getPool().query<{ id: string }>(
    `INSERT INTO api_tokens (user_id, name, token_hash, prefix, scopes, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [input.userId, input.name, issued.hash, prefix, input.scopes, expires.toISOString()],
  );
  return { id: Number(inserted.rows[0]?.id), token: `pl_${issued.token}`, prefix, expiresAt: expires.toISOString() };
}

export async function principalFromAuthorization(header: string | null) {
  if (!header?.startsWith("Bearer pl_")) return null;
  const secret = header.slice("Bearer pl_".length);
  if (secret.length < 8) return null;
  const rows = await getPool().query<{
    id: string;
    token_hash: Buffer;
    user_id: string;
    role: AdminRole;
    status: string;
    scopes: string[];
    expires_at: Date;
    revoked_at: Date | null;
  }>(
    `SELECT t.id, t.token_hash, t.user_id, t.scopes, t.expires_at, t.revoked_at, u.role, u.status
     FROM api_tokens t JOIN admin_users u ON u.id = t.user_id
     WHERE t.prefix = $1 AND t.revoked_at IS NULL AND t.expires_at > now()`,
    [secret.slice(0, 8)],
  );
  for (const row of rows.rows) {
    if (!tokenMatches(row.token_hash, secret)) continue;
    if (row.status !== "active") return null;
    await getPool().query("UPDATE api_tokens SET last_used_at = now() WHERE id = $1", [row.id]);
    return { tokenId: Number(row.id), userId: Number(row.user_id), role: row.role, scopes: row.scopes ?? [] };
  }
  return null;
}

export function scopeAllows(role: AdminRole, scopes: string[], scope: string) {
  if (!scopes.includes(scope)) return false;
  if (scope === "pii:read") return roleAllows(role, "pii");
  if (scope === "videos:read" || scope === "videos:download") return roleAllows(role, "download");
  if (scope === "exports:create") return roleAllows(role, "export");
  if (scope === "tokens:manage") return role === "owner";
  return false;
}

export async function revokeApiToken(id: number) {
  await getPool().query("UPDATE api_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL", [id]);
}
