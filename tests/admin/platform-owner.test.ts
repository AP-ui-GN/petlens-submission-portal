import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resetDatabase } from "../helpers/db";
import { getPool } from "../../src/server/db/pool";
import { hashPassword } from "../../src/server/auth/password";
import { loginAdmin } from "../../src/server/auth/admin";
import { assertAdminMutationAllowed, bootstrapPlatformOwner, PLATFORM_OWNER_EMAIL } from "../../src/server/auth/platform-owner";
import { registerPortalAccount } from "../../src/server/auth/portal";

describe("platform owner bootstrap", () => {
  it("creates the designated owner once and refuses a weak disclosed password", async () => {
    await resetDatabase();
    await assert.rejects(() => bootstrapPlatformOwner({ password: "petlens123" }), /disclosed|12 characters/);
    const created = await bootstrapPlatformOwner({ password: "correct horse battery" });
    assert.equal(created.created, true);
    assert.equal(created.email, PLATFORM_OWNER_EMAIL);
    const again = await bootstrapPlatformOwner({ password: "another strong password" });
    assert.equal(again.created, false);
    const rows = await getPool().query("SELECT email, role, must_change_password FROM admin_users WHERE email = $1", [PLATFORM_OWNER_EMAIL]);
    assert.equal(rows.rowCount, 1);
    assert.equal(rows.rows[0]?.role, "owner");
    assert.equal(rows.rows[0]?.must_change_password, true);
    const session = await loginAdmin({ email: PLATFORM_OWNER_EMAIL, password: "correct horse battery" });
    assert.equal(session.status, "authenticated");
    if (session.status !== "authenticated") return;
    assert.equal(session.role, "owner");
    assert.equal(session.mustChangePassword, true);
    assert.equal(session.mustEnrollMfa, true);
  });

  it("promotes an existing designated account and blocks demotion of the sole owner", async () => {
    await resetDatabase();
    await getPool().query(
      "INSERT INTO admin_users (email, display_name, role, password_hash) VALUES ($1, 'Existing', 'admin', $2)",
      [PLATFORM_OWNER_EMAIL, await hashPassword("correct horse battery")],
    );
    const promoted = await bootstrapPlatformOwner({});
    assert.equal(promoted.promoted, true);
    const owner = await getPool().query<{ id: string }>("SELECT id::text FROM admin_users WHERE email = $1", [PLATFORM_OWNER_EMAIL]);
    await assert.rejects(() => assertAdminMutationAllowed(Number(owner.rows[0]?.id), { role: "admin" }), /cannot be demoted/);
    await assert.rejects(() => assertAdminMutationAllowed(Number(owner.rows[0]?.id), { status: "disabled" }), /cannot be suspended/);
    await registerPortalAccount({
      email: "researcher-owner@lab.edu",
      fullName: "Researcher",
      password: "correct horse battery",
      kind: "researcher",
    });
    const portal = await getPool().query("SELECT role FROM admin_users WHERE email = 'researcher-owner@lab.edu'");
    assert.equal(portal.rowCount, 0);
  });
});
