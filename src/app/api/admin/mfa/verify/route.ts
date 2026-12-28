import { NextResponse } from "next/server";
import {
  clearedSessionCookies,
  createAdminSession,
  mfaChallengeCookie,
  readCookie,
  sessionCookie,
} from "@/server/auth/admin";
import { verifyMfaChallenge } from "@/server/auth/mfa";
import { originAllowed, redirectTo } from "@/server/security/origin";
import { enforceRateLimit } from "@/server/rate-limit";
import { clientIp } from "@/server/security/client-ip";
import { getPool } from "@/server/db/pool";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  if (!(await enforceRateLimit(`admin-mfa-verify:${clientIp(request)}`, 20, 60_000))) {
    return NextResponse.json({ ok: false, message: "Too many authenticator attempts. Wait a moment and try again." }, { status: 429 });
  }
  const challengeId = readCookie(request, "petlens_admin_mfa");
  if (!challengeId) return NextResponse.json({ ok: false, message: "The authenticator check expired. Sign in again." }, { status: 401 });
  const form = await request.formData().catch(() => null);
  try {
    const verified = await verifyMfaChallenge({
      challengeId,
      code: String(form?.get("code") ?? ""),
      recoveryCode: String(form?.get("recoveryCode") ?? ""),
    });
    const session = await createAdminSession({
      userId: verified.userId,
      mfaVerified: !verified.recovered,
      userAgent: request.headers.get("user-agent") ?? undefined,
    });
    await getPool().query("UPDATE admin_users SET last_login_at = now() WHERE id = $1", [verified.userId]);
    const next = verified.recovered ? "/admin/mfa" : "/admin";
    const response = redirectTo(request, next);
    for (const cookie of clearedSessionCookies()) response.headers.append("set-cookie", cookie);
    for (const cookie of sessionCookie(session.sessionId, session.csrf)) response.headers.append("set-cookie", cookie);
    return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : "The authenticator code was not accepted.";
    const response = NextResponse.json({ ok: false, message }, { status: 401 });
    if (challengeId) response.headers.append("set-cookie", mfaChallengeCookie(challengeId));
    return response;
  }
}
