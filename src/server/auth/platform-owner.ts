import { getPool } from "@/server/db/pool";
import { hashPassword, passwordProblem } from "@/server/auth/password";

export const PLATFORM_OWNER_EMAIL = "petlens.app@gmail.com";

export function isPlatformOwnerEmail(email: string) {
  return email.trim().toLowerCase() === PLATFORM_OWNER_EMAIL;
}

export async function bootstrapPlatformOwner(input: {
  password?: string;
  displayName?: string;
}) {
  const email = PLATFORM_OWNER_EMAIL;
  const existing = await getPool().query<{ id: string; role: string; status: string; password_hash: string | null; must_change_password: boolean }>(
    "SELECT id::text, role, status, password_hash, must_change_password FROM admin_users WHERE email = $1",
    [email],
  );
  const row = existing.rows[0];
  if (!row) {
    const password = input.password ?? "";
    const problem = passwordProblem(password);
    if (problem) throw new Error(problem);
    if (password === "petlens123") throw new Error("The disclosed temporary password cannot be used.");
    const passwordHash = await hashPassword(password);
    const inserted = await getPool().query<{ id: string }>(
      `INSERT INTO admin_users (email, display_name, role, status, password_hash, must_change_password)
       VALUES ($1, $2, 'owner', 'active', $3, true)
       RETURNING id::text`,
      [email, input.displayName?.trim() || "PetLens platform owner", passwordHash],
    );
    await audit(inserted.rows[0]?.id ?? "", "admin.bootstrap_create");
    return { created: true, promoted: false, email, mustChangePassword: true };
  }

  await getPool().query(
    `UPDATE admin_users
     SET role = 'owner', status = 'active', display_name = COALESCE(NULLIF($2, ''), display_name)
     WHERE id = $1`,
    [row.id, input.displayName?.trim() || ""],
  );
  if (!row.password_hash && input.password) {
    const problem = passwordProblem(input.password);
    if (problem) throw new Error(problem);
    if (input.password === "petlens123") throw new Error("The disclosed temporary password cannot be used.");
    await getPool().query(
      "UPDATE admin_users SET password_hash = $2, must_change_password = true WHERE id = $1",
      [row.id, await hashPassword(input.password)],
    );
  }
  await audit(row.id, row.role === "owner" ? "admin.bootstrap_confirm" : "admin.bootstrap_promote");
  const refreshed = await getPool().query<{ must_change_password: boolean }>(
    "SELECT must_change_password FROM admin_users WHERE id = $1",
    [row.id],
  );
  return {
    created: false,
    promoted: row.role !== "owner",
    email,
    mustChangePassword: refreshed.rows[0]?.must_change_password === true,
  };
}

export async function assertAdminMutationAllowed(targetId: number, next: { role?: string; status?: string }) {
  const target = await getPool().query<{ email: string; role: string; status: string }>(
    "SELECT email::text, role, status FROM admin_users WHERE id = $1",
    [targetId],
  );
  const row = target.rows[0];
  if (!row) throw new Error("The administrator was not found.");
  if (isPlatformOwnerEmail(row.email)) {
    if (next.role && next.role !== "owner") throw new Error("The platform owner cannot be demoted.");
    if (next.status && next.status !== "active") throw new Error("The platform owner cannot be suspended.");
  }
  if (row.role === "owner" && ((next.role && next.role !== "owner") || next.status === "disabled")) {
    const owners = await getPool().query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM admin_users WHERE role = 'owner' AND status = 'active' AND id <> $1",
      [targetId],
    );
    if (Number(owners.rows[0]?.count ?? 0) === 0) {
      throw new Error("The last platform owner cannot be removed.");
    }
  }
}

async function audit(adminId: string, action: string) {
  await getPool().query(
    `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, after)
     VALUES ('system', $1, $2, 'admin_user', $1, $3::jsonb)`,
    [adminId, action, JSON.stringify({ email: PLATFORM_OWNER_EMAIL, role: "owner" })],
  );
}
