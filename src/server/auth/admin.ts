import { randomBytes } from "node:crypto";
import { getPool } from "@/server/db/pool";
import { hashToken } from "@/server/security/token";
import { verifyPassword } from "@/server/auth/password";
import { createMfaChallenge, requiresAdminMfa } from "@/server/auth/mfa";

export type AdminRole = "owner" | "admin" | "reviewer" | "dataset_user";

const SESSION_MS = 12 * 60 * 60 * 1000;
const LOCK_AFTER = 8;
const LOCK_MS = 15 * 60 * 1000;

export type AdminLoginResult =
  | {
      status: "authenticated";
      sessionId: string;
      csrf: string;
      role: AdminRole;
      userId: number;
      mustChangePassword: boolean;
      mustEnrollMfa: boolean;
    }
  | {
      status: "mfa_required";
      challengeId: string;
      role: AdminRole;
      userId: number;
    };

export async function loginAdmin(input: {
  email: string;
  password?: string;
  ipHash?: string;
  userAgent?: string;
}): Promise<AdminLoginResult> {
  if (process.env.PETLENS_ENV === "production" && process.env.PETLENS_ADMIN_DEV_LOGIN === "1") {
    throw new Error("Development admin login is disabled in production.");
  }
  const email = input.email.trim().toLowerCase();
  const user = await getPool().query<{
    id: string;
    email: string;
    role: AdminRole;
    status: string;
    password_hash: string | null;
    must_change_password: boolean;
    totp_enabled: boolean;
    failed_login_count: number;
    locked_until: Date | null;
  }>(
    `SELECT id, email::text, role, status, password_hash, must_change_password, totp_enabled, failed_login_count, locked_until
     FROM admin_users WHERE email = $1`,
    [email],
  );
  const row = user.rows[0];
  if (!row || row.status !== "active") throw new Error("This account is not allowed.");
  if (row.locked_until && row.locked_until.getTime() > Date.now()) {
    throw new Error("This account is temporarily locked. Try again later.");
  }
  const dev = process.env.PETLENS_ADMIN_DEV_LOGIN === "1" && process.env.PETLENS_ENV !== "production";
  if (!dev) {
    const ok = await verifyPassword(input.password ?? "", row.password_hash);
    if (!ok) {
      await recordFailedLogin(Number(row.id), row.failed_login_count);
      throw new Error("The email or password was not accepted.");
    }
  }
  await getPool().query("UPDATE admin_users SET failed_login_count = 0, locked_until = NULL WHERE id = $1", [row.id]);
  const needsMfa = requiresAdminMfa(row.email, row.role);
  if (needsMfa && row.totp_enabled) {
    const challengeId = await createMfaChallenge(Number(row.id));
    await audit(row.id, "admin.mfa_challenge");
    return { status: "mfa_required", challengeId, role: row.role, userId: Number(row.id) };
  }
  const session = await createAdminSession({
    userId: Number(row.id),
    ipHash: input.ipHash,
    userAgent: input.userAgent,
    mfaVerified: !needsMfa,
  });
  await getPool().query("UPDATE admin_users SET last_login_at = now() WHERE id = $1", [row.id]);
  await audit(row.id, "admin.login");
  return {
    status: "authenticated",
    sessionId: session.sessionId,
    csrf: session.csrf,
    role: row.role,
    userId: Number(row.id),
    mustChangePassword: row.must_change_password,
    mustEnrollMfa: needsMfa && !row.totp_enabled,
  };
}

export async function createAdminSession(input: {
  userId: number;
  ipHash?: string;
  userAgent?: string;
  mfaVerified: boolean;
}) {
  const sessionId = randomBytes(32).toString("base64url");
  const csrf = randomBytes(32).toString("base64url");
  await getPool().query(
    `INSERT INTO admin_sessions (id_hash, user_id, expires_at, ip_hash, user_agent, mfa_verified)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [hashToken(sessionId), input.userId, new Date(Date.now() + SESSION_MS).toISOString(), input.ipHash ?? null, input.userAgent ?? null, input.mfaVerified],
  );
  return { sessionId, csrf };
}

export async function endAdminSession(sessionId: string | undefined) {
  if (!sessionId) return;
  await getPool().query("UPDATE admin_sessions SET expires_at = now() WHERE id_hash = $1", [hashToken(sessionId)]);
}

export async function adminFromSession(sessionId: string | undefined) {
  const session = await loadAdminSession(sessionId);
  if (!session) return null;
  if (requiresAdminMfa(session.email, session.role) && (!session.totpEnabled || !session.mfaVerified)) return null;
  return {
    userId: session.userId,
    role: session.role,
    mustChangePassword: session.mustChangePassword,
    email: session.email,
    mfaVerified: session.mfaVerified,
    totpEnabled: session.totpEnabled,
  };
}

export async function adminFromEnrollmentSession(sessionId: string | undefined) {
  const session = await loadAdminSession(sessionId);
  if (!session) return null;
  return session;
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

export function mfaChallengeCookie(challengeId: string) {
  const secure = process.env.PETLENS_ENV === "production" ? "; Secure" : "";
  return `petlens_admin_mfa=${challengeId}; HttpOnly; Path=/; SameSite=Lax; Max-Age=300${secure}`;
}

export function clearedSessionCookies() {
  const secure = process.env.PETLENS_ENV === "production" ? "; Secure" : "";
  return [
    `petlens_admin=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`,
    `petlens_csrf=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`,
    `petlens_admin_mfa=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`,
  ];
}

export function csrfMatches(cookie: string | undefined, header: string | undefined) {
  return Boolean(cookie && header && cookie === header);
}

export function readCookie(request: Request, name: string) {
  const header = request.headers.get("cookie") ?? "";
  const match = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}

async function loadAdminSession(sessionId: string | undefined) {
  if (!sessionId) return null;
  const result = await getPool().query<{
    user_id: string;
    email: string;
    role: AdminRole;
    status: string;
    must_change_password: boolean;
    totp_enabled: boolean;
    mfa_verified: boolean;
  }>(
    `SELECT s.user_id, u.email::text, u.role, u.status, u.must_change_password, u.totp_enabled, s.mfa_verified
     FROM admin_sessions s JOIN admin_users u ON u.id = s.user_id
     WHERE s.id_hash = $1 AND s.expires_at > now()`,
    [hashToken(sessionId)],
  );
  const row = result.rows[0];
  if (!row || row.status !== "active") return null;
  return {
    userId: Number(row.user_id),
    email: row.email,
    role: row.role,
    mustChangePassword: row.must_change_password,
    totpEnabled: row.totp_enabled,
    mfaVerified: row.mfa_verified,
  };
}

async function recordFailedLogin(userId: number, current: number) {
  const next = current + 1;
  const lockedUntil = next >= LOCK_AFTER ? new Date(Date.now() + LOCK_MS).toISOString() : null;
  await getPool().query(
    "UPDATE admin_users SET failed_login_count = $2, locked_until = COALESCE($3, locked_until) WHERE id = $1",
    [userId, next, lockedUntil],
  );
}

async function audit(adminId: string, action: string) {
  await getPool().query(
    `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id) VALUES ('admin', $1, $2, 'admin_user', $1)`,
    [adminId, action],
  );
}
