import { randomBytes } from "node:crypto";
import { getPool } from "@/server/db/pool";
import { hashPassword, passwordProblem, verifyPassword } from "@/server/auth/password";
import { hashToken } from "@/server/security/token";

const SESSION_MS = 12 * 60 * 60 * 1000;

export async function registerPortalAccount(input: { email: string; fullName: string; password: string; kind: "researcher" | "owner" }) {
  const problem = passwordProblem(input.password);
  if (problem) throw new Error(problem);
  const email = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);
  const inserted = await getPool().query<{ id: string }>(
    `INSERT INTO portal_accounts (email, full_name, password_hash, kind)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO NOTHING
     RETURNING id`,
    [email, input.fullName.trim(), passwordHash, input.kind],
  );
  if (!inserted.rows[0]) throw new Error("An account with this email already exists.");
  return loginPortalAccount({ email, password: input.password });
}

export async function loginPortalAccount(input: { email: string; password: string }) {
  const account = await getPool().query<{ id: string; password_hash: string; status: string; kind: string; full_name: string }>(
    "SELECT id, password_hash, status, kind, full_name FROM portal_accounts WHERE email = $1",
    [input.email.trim().toLowerCase()],
  );
  const row = account.rows[0];
  if (!row || row.status !== "active" || !(await verifyPassword(input.password, row.password_hash))) {
    throw new Error("The email or password was not accepted.");
  }
  const sessionId = randomBytes(32).toString("base64url");
  await getPool().query(
    "INSERT INTO portal_sessions (id_hash, account_id, expires_at) VALUES ($1, $2, $3)",
    [hashToken(sessionId), row.id, new Date(Date.now() + SESSION_MS).toISOString()],
  );
  await getPool().query("UPDATE portal_accounts SET last_login_at = now() WHERE id = $1", [row.id]);
  return { sessionId, accountId: Number(row.id), kind: row.kind, fullName: row.full_name };
}

export async function portalAccountFromSession(sessionId: string | undefined) {
  if (!sessionId) return null;
  const result = await getPool().query<{ account_id: string; email: string; full_name: string; kind: string; status: string }>(
    `SELECT s.account_id, a.email::text, a.full_name, a.kind, a.status
     FROM portal_sessions s JOIN portal_accounts a ON a.id = s.account_id
     WHERE s.id_hash = $1 AND s.expires_at > now()`,
    [hashToken(sessionId)],
  );
  const row = result.rows[0];
  if (!row || row.status !== "active") return null;
  return { accountId: Number(row.account_id), email: row.email, fullName: row.full_name, kind: row.kind };
}

export function portalCookie(sessionId: string) {
  const secure = process.env.PETLENS_ENV === "production" ? "; Secure" : "";
  return `petlens_portal=${sessionId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200${secure}`;
}

export async function endPortalSession(sessionId: string | undefined) {
  if (!sessionId) return;
  await getPool().query("DELETE FROM portal_sessions WHERE id_hash = $1", [hashToken(sessionId)]);
}
