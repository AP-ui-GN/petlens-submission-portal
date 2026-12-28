import { NextResponse } from "next/server";
import { loginAdmin, mfaChallengeCookie, sessionCookie } from "@/server/auth/admin";
import { clientIp } from "@/server/security/client-ip";
import { originAllowed, redirectTo } from "@/server/security/origin";
import { enforceRateLimit } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  if (!(await enforceRateLimit(`admin-login:${clientIp(request)}`, 20, 60_000))) {
    return NextResponse.json({ ok: false, message: "Too many sign-in attempts. Wait a moment and try again." }, { status: 429 });
  }
  const contentType = request.headers.get("content-type") ?? "";
  const form = contentType.includes("application/json") ? null : await request.formData().catch(() => null);
  const json = form ? null : ((await request.json().catch(() => null)) as { email?: string; password?: string } | null);
  const email = String(form?.get("email") ?? json?.email ?? "").trim();
  const password = String(form?.get("password") ?? json?.password ?? "");
  if (!email) return NextResponse.json({ ok: false, message: "Sign-in is incomplete." }, { status: 400 });
  try {
    const session = await loginAdmin({ email, password, userAgent: request.headers.get("user-agent") ?? undefined });
    if (session.status === "mfa_required") {
      if (form) {
        const response = redirectTo(request, "/admin/mfa");
        response.headers.append("set-cookie", mfaChallengeCookie(session.challengeId));
        return response;
      }
      const response = NextResponse.json({ ok: true, mfaRequired: true, role: session.role });
      response.headers.append("set-cookie", mfaChallengeCookie(session.challengeId));
      return response;
    }
    const next = session.mustChangePassword ? "/admin/password" : session.mustEnrollMfa ? "/admin/mfa" : "/admin";
    if (form) {
      const response = redirectTo(request, next);
      for (const cookie of sessionCookie(session.sessionId, session.csrf)) response.headers.append("set-cookie", cookie);
      return response;
    }
    const response = NextResponse.json({
      ok: true,
      role: session.role,
      mustChangePassword: session.mustChangePassword,
      mustEnrollMfa: session.mustEnrollMfa,
    });
    for (const cookie of sessionCookie(session.sessionId, session.csrf)) response.headers.append("set-cookie", cookie);
    return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sign-in failed.";
    return NextResponse.json({ ok: false, message }, { status: 401 });
  }
}
