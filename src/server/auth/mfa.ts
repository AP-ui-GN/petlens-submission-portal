import { randomBytes } from "node:crypto";
import QRCode from "qrcode";
import { getPool } from "@/server/db/pool";
import { decryptJson, encryptJson } from "@/server/security/secret";
import { hashToken, newSecretToken } from "@/server/security/token";
import { isPlatformOwnerEmail } from "@/server/auth/platform-owner";
import { generateTotpSecret, totpUri, verifyTotp } from "@/server/auth/totp";

type AdminRole = "owner" | "admin" | "reviewer" | "dataset_user";

const CHALLENGE_MS = 5 * 60 * 1000;
const RECOVERY_CODE_COUNT = 8;

export function requiresAdminMfa(email: string, role: AdminRole | string) {
  if (isPlatformOwnerEmail(email)) return true;
  return role === "owner" && process.env.PETLENS_ENV === "production";
}

export async function createMfaChallenge(userId: number) {
  const challenge = newSecretToken();
  await getPool().query("DELETE FROM admin_mfa_challenges WHERE user_id = $1 OR expires_at <= now()", [userId]);
  await getPool().query(
    "INSERT INTO admin_mfa_challenges (id_hash, user_id, expires_at) VALUES ($1, $2, $3)",
    [challenge.hash, userId, new Date(Date.now() + CHALLENGE_MS).toISOString()],
  );
  return challenge.token;
}

export async function mfaChallengeUser(challengeId: string | undefined) {
  if (!challengeId) return null;
  const result = await getPool().query<{ user_id: string; email: string; role: AdminRole; status: string; attempts: number }>(
    `SELECT c.user_id::text, u.email::text, u.role, u.status, c.attempts
     FROM admin_mfa_challenges c
     JOIN admin_users u ON u.id = c.user_id
     WHERE c.id_hash = $1 AND c.expires_at > now()`,
    [hashToken(challengeId)],
  );
  const row = result.rows[0];
  if (!row || row.status !== "active") return null;
  return { userId: Number(row.user_id), email: row.email, role: row.role, attempts: row.attempts };
}

export async function startMfaEnrollment(userId: number) {
  const user = await loadAdmin(userId);
  if (user.totp_enabled) throw new Error("Authenticator enrollment is already complete.");
  let secret = user.totp_secret_enc ? decryptJson<{ secret: string }>(user.totp_secret_enc).secret : "";
  if (!secret) {
    secret = generateTotpSecret();
    await getPool().query("UPDATE admin_users SET totp_secret_enc = $2, totp_enabled = false WHERE id = $1", [
      userId,
      encryptJson({ secret }),
    ]);
    await audit(userId, "admin.mfa_enroll_start");
  }
  const uri = totpUri({ secret, email: user.email });
  const qrSvg = await QRCode.toString(uri, { type: "svg", margin: 1, width: 192 });
  return { secret, uri, qrSvg, email: user.email };
}

export async function confirmMfaEnrollment(userId: number, code: string) {
  const user = await loadAdmin(userId);
  if (!user.totp_secret_enc) throw new Error("Start authenticator enrollment first.");
  const secret = decryptJson<{ secret: string }>(user.totp_secret_enc).secret;
  if (!verifyTotp(secret, code)) throw new Error("The authenticator code was not accepted.");
  const recoveryCodes = await replaceRecoveryCodes(userId);
  await getPool().query("UPDATE admin_users SET totp_enabled = true WHERE id = $1", [userId]);
  await revokeAdminSessions(userId);
  await audit(userId, "admin.mfa_enroll_complete");
  return { recoveryCodes, role: user.role };
}

export async function verifyMfaChallenge(input: { challengeId: string; code?: string; recoveryCode?: string }) {
  const challenge = await mfaChallengeUser(input.challengeId);
  if (!challenge) throw new Error("The authenticator check expired. Sign in again.");
  if (challenge.attempts >= 8) {
    await getPool().query("DELETE FROM admin_mfa_challenges WHERE id_hash = $1", [hashToken(input.challengeId)]);
    throw new Error("Too many authenticator attempts. Sign in again.");
  }
  const user = await loadAdmin(challenge.userId);
  if (!user.totp_enabled || !user.totp_secret_enc) throw new Error("Authenticator enrollment is required.");
  const secret = decryptJson<{ secret: string }>(user.totp_secret_enc).secret;
  const totpOk = input.code ? verifyTotp(secret, input.code) : false;
  const recovery = !totpOk && input.recoveryCode ? await consumeRecoveryCode(challenge.userId, input.recoveryCode) : false;
  if (!totpOk && !recovery) {
    await getPool().query("UPDATE admin_mfa_challenges SET attempts = attempts + 1 WHERE id_hash = $1", [hashToken(input.challengeId)]);
    await audit(challenge.userId, "admin.mfa_failed");
    throw new Error("The authenticator code was not accepted.");
  }
  await getPool().query("DELETE FROM admin_mfa_challenges WHERE user_id = $1", [challenge.userId]);
  if (recovery) {
    await getPool().query("UPDATE admin_users SET totp_enabled = false, totp_secret_enc = NULL WHERE id = $1", [challenge.userId]);
    await getPool().query("DELETE FROM admin_mfa_recovery_codes WHERE user_id = $1", [challenge.userId]);
    await revokeAdminSessions(challenge.userId);
    await audit(challenge.userId, "admin.mfa_recovery_used");
    return { userId: challenge.userId, role: challenge.role, email: challenge.email, recovered: true as const };
  }
  await audit(challenge.userId, "admin.mfa_verified");
  return { userId: challenge.userId, role: challenge.role, email: challenge.email, recovered: false as const };
}

export async function resetAdminMfa(email: string) {
  const user = await getPool().query<{ id: string; role: string }>(
    "SELECT id::text, role FROM admin_users WHERE email = $1",
    [email.trim().toLowerCase()],
  );
  const row = user.rows[0];
  if (!row) throw new Error("The administrator was not found.");
  await getPool().query(
    "UPDATE admin_users SET totp_enabled = false, totp_secret_enc = NULL WHERE id = $1",
    [row.id],
  );
  await getPool().query("DELETE FROM admin_mfa_recovery_codes WHERE user_id = $1", [row.id]);
  await getPool().query("DELETE FROM admin_mfa_challenges WHERE user_id = $1", [row.id]);
  await revokeAdminSessions(Number(row.id));
  await audit(Number(row.id), "admin.mfa_reset");
  return { email: email.trim().toLowerCase(), role: row.role, totpEnabled: false };
}

export async function revokeAdminSessions(userId: number) {
  await getPool().query("UPDATE admin_sessions SET expires_at = now() WHERE user_id = $1 AND expires_at > now()", [userId]);
}

async function replaceRecoveryCodes(userId: number) {
  await getPool().query("DELETE FROM admin_mfa_recovery_codes WHERE user_id = $1", [userId]);
  const codes: string[] = [];
  for (let index = 0; index < RECOVERY_CODE_COUNT; index += 1) {
    const code = formatRecoveryCode(randomBytes(5).toString("hex"));
    codes.push(code);
    await getPool().query(
      "INSERT INTO admin_mfa_recovery_codes (user_id, code_hash) VALUES ($1, $2)",
      [userId, hashToken(normalizeRecoveryCode(code))],
    );
  }
  return codes;
}

async function consumeRecoveryCode(userId: number, code: string) {
  const normalized = normalizeRecoveryCode(code);
  if (normalized.length < 8) return false;
  const result = await getPool().query<{ id: string }>(
    `UPDATE admin_mfa_recovery_codes
     SET used_at = now()
     WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
     RETURNING id::text`,
    [userId, hashToken(normalized)],
  );
  return Boolean(result.rows[0]);
}

async function loadAdmin(userId: number) {
  const result = await getPool().query<{
    email: string;
    role: AdminRole;
    totp_enabled: boolean;
    totp_secret_enc: Buffer | null;
  }>("SELECT email::text, role, totp_enabled, totp_secret_enc FROM admin_users WHERE id = $1", [userId]);
  const row = result.rows[0];
  if (!row) throw new Error("The administrator was not found.");
  return row;
}

async function audit(adminId: number, action: string) {
  await getPool().query(
    `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id)
     VALUES ('admin', $1, $2, 'admin_user', $1)`,
    [String(adminId), action],
  );
}

function formatRecoveryCode(hex: string) {
  const value = hex.toUpperCase();
  return `${value.slice(0, 4)}-${value.slice(4, 8)}-${value.slice(8)}`;
}

function normalizeRecoveryCode(code: string) {
  return code.toUpperCase().replace(/[^A-F0-9]/g, "");
}
