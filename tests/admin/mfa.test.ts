import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resetDatabase } from "../helpers/db";
import { getPool } from "../../src/server/db/pool";
import { adminFromSession, createAdminSession, loginAdmin } from "../../src/server/auth/admin";
import { bootstrapPlatformOwner, PLATFORM_OWNER_EMAIL } from "../../src/server/auth/platform-owner";
import { confirmMfaEnrollment, resetAdminMfa, startMfaEnrollment, verifyMfaChallenge } from "../../src/server/auth/mfa";
import { totpAt } from "../../src/server/auth/totp";
import { POST as probeStorage } from "../../src/app/api/admin/storage/probe/route";

describe("platform owner MFA", () => {
  it("blocks administration until TOTP enrollment and verification succeed", async () => {
    await resetDatabase();
    await bootstrapPlatformOwner({ password: "correct horse battery" });
    const login = await loginAdmin({ email: PLATFORM_OWNER_EMAIL, password: "correct horse battery" });
    assert.equal(login.status, "authenticated");
    if (login.status !== "authenticated") return;
    assert.equal(login.mustEnrollMfa, true);
    assert.equal(await adminFromSession(login.sessionId), null);

    const owner = await getPool().query<{ id: string; role: string }>(
      "SELECT id::text, role FROM admin_users WHERE email = $1",
      [PLATFORM_OWNER_EMAIL],
    );
    const userId = Number(owner.rows[0]?.id);
    const started = await startMfaEnrollment(userId);
    assert.match(started.uri, /otpauth:\/\/totp\//);
    assert.match(started.qrSvg, /<svg/);
    const confirmed = await confirmMfaEnrollment(userId, totpAt(started.secret));
    assert.equal(confirmed.recoveryCodes.length, 8);
    const role = await getPool().query<{ role: string }>("SELECT role FROM admin_users WHERE id = $1", [userId]);
    assert.equal(role.rows[0]?.role, "owner");

    const challenged = await loginAdmin({ email: PLATFORM_OWNER_EMAIL, password: "correct horse battery" });
    assert.equal(challenged.status, "mfa_required");
    if (challenged.status !== "mfa_required") return;
    await assert.rejects(() => verifyMfaChallenge({ challengeId: challenged.challengeId, code: "000000" }), /not accepted/);
    const verified = await verifyMfaChallenge({ challengeId: challenged.challengeId, code: totpAt(started.secret) });
    assert.equal(verified.recovered, false);
    const session = await createAdminSession({ userId, mfaVerified: true });
    const admin = await adminFromSession(session.sessionId);
    assert.equal(admin?.role, "owner");

    const recoveredLogin = await loginAdmin({ email: PLATFORM_OWNER_EMAIL, password: "correct horse battery" });
    assert.equal(recoveredLogin.status, "mfa_required");
    if (recoveredLogin.status !== "mfa_required") return;
    const recovered = await verifyMfaChallenge({
      challengeId: recoveredLogin.challengeId,
      recoveryCode: confirmed.recoveryCodes[0],
    });
    assert.equal(recovered.recovered, true);
    const afterRecovery = await getPool().query<{ role: string; totp_enabled: boolean }>(
      "SELECT role, totp_enabled FROM admin_users WHERE id = $1",
      [userId],
    );
    assert.equal(afterRecovery.rows[0]?.role, "owner");
    assert.equal(afterRecovery.rows[0]?.totp_enabled, false);

    const reset = await resetAdminMfa(PLATFORM_OWNER_EMAIL);
    assert.equal(reset.role, "owner");
    const audits = await getPool().query("SELECT action FROM audit_events WHERE action LIKE 'admin.mfa%'");
    assert.equal((audits.rowCount ?? 0) > 0, true);
  });

  it("rejects a storage probe from an enrollment session that has not completed MFA", async () => {
    await resetDatabase();
    await bootstrapPlatformOwner({ password: "correct horse battery" });
    const login = await loginAdmin({ email: PLATFORM_OWNER_EMAIL, password: "correct horse battery" });
    assert.equal(login.status, "authenticated");
    if (login.status !== "authenticated") return;
    const response = await probeStorage(
      new Request("http://localhost/api/admin/storage/probe", {
        method: "POST",
        headers: {
          origin: "http://localhost",
          host: "localhost",
          cookie: `petlens_admin=${login.sessionId}; petlens_csrf=csrf-token`,
        },
        body: new URLSearchParams({ csrf: "csrf-token" }),
      }),
    );
    assert.equal(response.status, 403);
  });
});
