import { NextResponse } from "next/server";
import { adminFromEnrollmentSession, createAdminSession, csrfMatches, readCookie, sessionCookie } from "@/server/auth/admin";
import { confirmMfaEnrollment } from "@/server/auth/mfa";
import { originAllowed } from "@/server/security/origin";
import { enforceRateLimit } from "@/server/rate-limit";
import { clientIp } from "@/server/security/client-ip";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  if (!(await enforceRateLimit(`admin-mfa-enroll:${clientIp(request)}`, 20, 60_000))) {
    return NextResponse.json({ ok: false, message: "Too many authenticator attempts. Wait a moment and try again." }, { status: 429 });
  }
  const admin = await adminFromEnrollmentSession(readCookie(request, "petlens_admin"));
  if (!admin) return NextResponse.json({ ok: false, message: "Administrator sign-in is required." }, { status: 401 });
  if (admin.mustChangePassword) {
    return NextResponse.json({ ok: false, message: "Change the temporary administrator password first." }, { status: 403 });
  }
  const form = await request.formData().catch(() => null);
  if (!csrfMatches(readCookie(request, "petlens_csrf"), String(form?.get("csrf") ?? ""))) {
    return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  }
  try {
    const confirmed = await confirmMfaEnrollment(admin.userId, String(form?.get("code") ?? ""));
    const session = await createAdminSession({ userId: admin.userId, mfaVerified: true, userAgent: request.headers.get("user-agent") ?? undefined });
    const codes = confirmed.recoveryCodes.map((code) => `<li>${code}</li>`).join("");
    const response = new NextResponse(
      `<!doctype html><html><body style="font-family:sans-serif;max-width:36rem;margin:3rem auto;padding:0 1.5rem">
        <h1>Save these recovery codes</h1>
        <p>Each code works once if the authenticator is unavailable. PetLens will not show them again.</p>
        <ul>${codes}</ul>
        <p><a href="/admin">Continue to administration</a></p>
      </body></html>`,
      { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
    );
    for (const cookie of sessionCookie(session.sessionId, session.csrf)) response.headers.append("set-cookie", cookie);
    return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Enrollment failed.";
    return NextResponse.json({ ok: false, message }, { status: 401 });
  }
}
