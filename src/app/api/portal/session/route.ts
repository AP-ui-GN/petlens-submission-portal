import { NextResponse } from "next/server";
import { loginPortalAccount, portalCookie, registerPortalAccount } from "@/server/auth/portal";
import { originAllowed, redirectTo } from "@/server/security/origin";
import { enforceRateLimit } from "@/server/rate-limit";
import { clientIp } from "@/server/security/client-ip";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  if (!(await enforceRateLimit(`portal-login:${clientIp(request)}`, 20, 60_000))) {
    return NextResponse.json({ ok: false, message: "Too many sign-in attempts. Wait a moment and try again." }, { status: 429 });
  }
  const contentType = request.headers.get("content-type") ?? "";
  const form = contentType.includes("application/json") ? null : await request.formData().catch(() => null);
  const json = form ? null : ((await request.json().catch(() => null)) as { intent?: string; email?: string; password?: string; fullName?: string; kind?: string } | null);
  const intent = String(form?.get("intent") ?? json?.intent ?? "login");
  try {
    const session = intent === "register"
      ? await registerPortalAccount({
          email: String(form?.get("email") ?? json?.email ?? ""),
          fullName: String(form?.get("fullName") ?? json?.fullName ?? ""),
          password: String(form?.get("password") ?? json?.password ?? ""),
          kind: String(form?.get("kind") ?? json?.kind ?? "") === "owner" ? "owner" : "researcher",
        })
      : await loginPortalAccount({
          email: String(form?.get("email") ?? json?.email ?? ""),
          password: String(form?.get("password") ?? json?.password ?? ""),
        });
    const response = form ? redirectTo(request, "/data-center") : NextResponse.json({ ok: true, kind: session.kind, fullName: session.fullName });
    response.headers.append("set-cookie", portalCookie(session.sessionId));
    return response;
  } catch (error) {
    return NextResponse.json({ ok: false, message: error instanceof Error ? error.message : "Sign-in failed." }, { status: 401 });
  }
}
