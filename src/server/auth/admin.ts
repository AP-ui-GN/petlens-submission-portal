import { randomBytes } from "node:crypto";
import { getPool } from "@/server/db/pool";
import { hashToken, tokenMatches } from "@/server/security/token";

export type AdminRole = "owner" | "admin" | "reviewer" | "dataset_user";

const SESSION_MS = 12 * 60 * 60 * 1000;

export async function loginAdmin(input: { email: string; idToken?: string; fetchImpl?: typeof fetch; ipHash?: string; userAgent?: string }) {
  if (process.env.PETLENS_ENV === "production" && process.env.PETLENS_ADMIN_DEV_LOGIN === "1") {
    throw new Error("Development admin login is disabled in production.");
  }
  if (input.idToken) {
    const email = await emailFromGoogleToken(input.idToken, input.fetchImpl ?? fetch);
    if (email.toLowerCase() !== input.email.toLowerCase()) throw new Error("The Google account does not match.");
  } else if (process.env.PETLENS_ADMIN_DEV_LOGIN !== "1" || process.env.PETLENS_ENV === "production") {
    throw new Error("Google sign-in is required.");
  }
  const user = await getPool().query<{ id: string; role: AdminRole; status: string }>(
    "SELECT id, role, status FROM admin_users WHERE email = $1",
    [input.email],
  );
  const row = user.rows[0];
  if (!row || row.status !== "active") throw new Error("This account is not allowed.");
  const sessionId = randomBytes(32).toString("base64url");
  const csrf = randomBytes(32).toString("base64url");
  await getPool().query(
    `INSERT INTO admin_sessions (id_hash, user_id, expires_at, ip_hash, user_agent) VALUES ($1, $2, $3, $4, $5)`,
    [hashToken(sessionId), row.id, new Date(Date.now() + SESSION_MS).toISOString(), input.ipHash ?? null, input.userAgent ?? null],
  );
  await getPool().query("UPDATE admin_users SET last_login_at = now() WHERE id = $1", [row.id]);
  await getPool().query(
    `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id) VALUES ('admin', $1, 'admin.login', 'admin_user', $2)`,
    [String(row.id), String(row.id)],
  );
  return { sessionId, csrf, role: row.role, userId: Number(row.id) };
}

export async function adminFromSession(sessionId: string | undefined) {
  if (!sessionId) return null;
  const result = await getPool().query<{ id_hash: Buffer; user_id: string; role: AdminRole; status: string; expires_at: Date }>(
    `SELECT s.id_hash, s.user_id, s.expires_at, u.role, u.status
     FROM admin_sessions s JOIN admin_users u ON u.id = s.user_id`,
  );
  for (const row of result.rows) {
    if (new Date(row.expires_at).getTime() < Date.now()) continue;
    if (row.status !== "active") continue;
    if (tokenMatches(row.id_hash, sessionId)) return { userId: Number(row.user_id), role: row.role };
  }
  return null;
}

export function roleAllows(role: AdminRole, action: "review" | "link" | "pii" | "download" | "tokens" | "export") {
  const matrix: Record<AdminRole, string[]> = {
    owner: ["review", "link", "pii", "download", "tokens", "export"],
    admin: ["review", "link", "pii", "download", "export"],
    reviewer: ["review", "pii", "download", "export"],
    dataset_user: ["download", "export"],
  };
  return matrix[role].includes(action);
}

async function emailFromGoogleToken(idToken: string, fetchImpl: typeof fetch) {
  const response = await fetchImpl(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
  const payload = (await response.json().catch(() => null)) as { email?: string; email_verified?: string } | null;
  if (!response.ok || !payload?.email || payload.email_verified === "false") throw new Error("Google did not confirm this account.");
  return payload.email;
}

export function sessionCookie(sessionId: string, csrf: string) {
  const secure = process.env.PETLENS_ENV === "production" ? "; Secure" : "";
  return [
    `petlens_admin=${sessionId}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_MS / 1000}${secure}`,
    `petlens_csrf=${csrf}; Path=/; SameSite=Lax; Max-Age=${SESSION_MS / 1000}${secure}`,
  ];
}

export function csrfMatches(cookie: string | undefined, header: string | undefined) {
  return Boolean(cookie && header && cookie === header);
}
