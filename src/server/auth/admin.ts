import { randomBytes } from "node:crypto";
import type { JWTVerifyGetKey } from "jose";
import { getPool } from "@/server/db/pool";
import { hashToken } from "@/server/security/token";
import { verifyGoogleIdToken } from "@/server/auth/google-id-token";

export { googleIdTokenProblem } from "@/server/auth/google-id-token";

export type AdminRole = "owner" | "admin" | "reviewer" | "dataset_user";

const SESSION_MS = 12 * 60 * 60 * 1000;

export async function loginAdmin(input: {
  email: string;
  idToken?: string;
  keys?: JWTVerifyGetKey;
  ipHash?: string;
  userAgent?: string;
}) {
  if (process.env.PETLENS_ENV === "production" && process.env.PETLENS_ADMIN_DEV_LOGIN === "1") {
    throw new Error("Development admin login is disabled in production.");
  }
  if (input.idToken) {
    const email = await verifyGoogleIdToken(input.idToken, process.env, input.keys);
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

export async function endAdminSession(sessionId: string | undefined) {
  if (!sessionId) return;
  await getPool().query("UPDATE admin_sessions SET expires_at = now() WHERE id_hash = $1", [hashToken(sessionId)]);
}

export async function adminFromSession(sessionId: string | undefined) {
  if (!sessionId) return null;
  const result = await getPool().query<{ user_id: string; role: AdminRole; status: string }>(
    `SELECT s.user_id, u.role, u.status
     FROM admin_sessions s JOIN admin_users u ON u.id = s.user_id
     WHERE s.id_hash = $1 AND s.expires_at > now()`,
    [hashToken(sessionId)],
  );
  const row = result.rows[0];
  if (!row || row.status !== "active") return null;
  return { userId: Number(row.user_id), role: row.role };
}

export function isAdministrativeRole(role: AdminRole) {
  return role === "owner" || role === "admin" || role === "reviewer";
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

export function sessionCookie(sessionId: string, csrf: string) {
  const secure = process.env.PETLENS_ENV === "production" ? "; Secure" : "";
  const maxAge = SESSION_MS / 1000;
  return [
    `petlens_admin=${sessionId}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${secure}`,
    `petlens_csrf=${csrf}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${secure}`,
  ];
}

export function clearedSessionCookies() {
  const secure = process.env.PETLENS_ENV === "production" ? "; Secure" : "";
  return [
    `petlens_admin=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`,
    `petlens_csrf=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`,
  ];
}

export function csrfMatches(cookie: string | undefined, header: string | undefined) {
  return Boolean(cookie && header && cookie === header);
}
