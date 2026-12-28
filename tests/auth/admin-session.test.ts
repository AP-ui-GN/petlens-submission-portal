import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { POST } from "../../src/app/api/admin/session/route";
import { adminFromSession, endAdminSession, loginAdmin } from "../../src/server/auth/admin";
import { getPool } from "../../src/server/db/pool";
import { resetRateLimitForTests } from "../../src/server/rate-limit";
import { resetDatabase } from "../helpers/db";

describe("admin session", () => {
  it("looks up a session by its hash and ignores an expired one", async () => {
    await resetDatabase();
    const previousLogin = process.env.PETLENS_ADMIN_DEV_LOGIN;
    const previousEnv = process.env.PETLENS_ENV;
    delete process.env.PETLENS_ENV;
    process.env.PETLENS_ADMIN_DEV_LOGIN = "1";
    try {
      await getPool().query("INSERT INTO admin_users (email, display_name, role) VALUES ('owner@petlens.test', 'Owner', 'owner')");
      const session = await loginAdmin({ email: "owner@petlens.test" });
      assert.equal(session.status, "authenticated");
      if (session.status !== "authenticated") return;
      const admin = await adminFromSession(session.sessionId);
      assert.equal(admin?.role, "owner");
      assert.equal(await adminFromSession("not-a-session"), null);
      await endAdminSession(session.sessionId);
      assert.equal(await adminFromSession(session.sessionId), null);
      const again = await loginAdmin({ email: "owner@petlens.test" });
      assert.equal(again.status, "authenticated");
      if (again.status !== "authenticated") return;
      assert.equal((await adminFromSession(again.sessionId))?.role, "owner");
      await getPool().query("UPDATE admin_sessions SET expires_at = now() - interval '1 minute'");
      assert.equal(await adminFromSession(again.sessionId), null);
    } finally {
      if (previousLogin === undefined) delete process.env.PETLENS_ADMIN_DEV_LOGIN;
      else process.env.PETLENS_ADMIN_DEV_LOGIN = previousLogin;
      if (previousEnv === undefined) delete process.env.PETLENS_ENV;
      else process.env.PETLENS_ENV = previousEnv;
    }
  });

  it("stops repeated sign-in attempts", async () => {
    resetRateLimitForTests();
    const previousEnv = process.env.PETLENS_ENV;
    delete process.env.PETLENS_ENV;
    try {
      let blocked = 0;
      for (let attempt = 0; attempt < 22; attempt += 1) {
        const response = await POST(
          new Request("http://localhost/api/admin/session", {
            method: "POST",
            headers: { origin: "http://localhost", host: "localhost", "content-type": "application/json" },
            body: JSON.stringify({ email: "nobody@petlens.test" }),
          }),
        );
        if (response.status === 429) blocked += 1;
      }
      assert.equal(blocked >= 2, true);
    } finally {
      resetRateLimitForTests();
      if (previousEnv === undefined) delete process.env.PETLENS_ENV;
      else process.env.PETLENS_ENV = previousEnv;
    }
  });
});
