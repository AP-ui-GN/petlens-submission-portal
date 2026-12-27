import { getPool } from "@/server/db/pool";
import { hashPassword, passwordProblem } from "@/server/auth/password";
import { hashToken, newSecretToken } from "@/server/security/token";

export async function issuePasswordReset(email: string, kind: "admin" | "portal") {
  const table = kind === "admin" ? "admin_users" : "portal_accounts";
  const account = await getPool().query<{ id: string }>(`SELECT id::text FROM ${table} WHERE email = $1`, [email.trim().toLowerCase()]);
  if (!account.rows[0]) return { issued: false as const };
  const token = newSecretToken();
  await getPool().query(
    `INSERT INTO password_reset_tokens (account_kind, account_id, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + interval '1 hour')`,
    [kind, account.rows[0].id, token.hash],
  );
  return { issued: true as const, token: token.token };
}

export async function resetPassword(input: { token: string; password: string; kind: "admin" | "portal" }) {
  const problem = passwordProblem(input.password);
  if (problem) throw new Error(problem);
  const row = await getPool().query<{ id: string; account_id: string }>(
    `SELECT id::text, account_id::text FROM password_reset_tokens
     WHERE token_hash = $1 AND account_kind = $2 AND used_at IS NULL AND expires_at > now()`,
    [hashToken(input.token), input.kind],
  );
  if (!row.rows[0]) throw new Error("The reset link is not valid.");
  const passwordHash = await hashPassword(input.password);
  const table = input.kind === "admin" ? "admin_users" : "portal_accounts";
  await getPool().query(`UPDATE ${table} SET password_hash = $2 WHERE id = $1`, [row.rows[0].account_id, passwordHash]);
  await getPool().query("UPDATE password_reset_tokens SET used_at = now() WHERE id = $1", [row.rows[0].id]);
  if (input.kind === "portal") {
    await getPool().query("DELETE FROM portal_sessions WHERE account_id = $1", [row.rows[0].account_id]);
  } else {
    await getPool().query("UPDATE admin_sessions SET expires_at = now() WHERE user_id = $1", [row.rows[0].account_id]);
  }
}
