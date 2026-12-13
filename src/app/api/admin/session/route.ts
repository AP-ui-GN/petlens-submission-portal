import { NextResponse } from "next/server";
import { loginAdmin, sessionCookie } from "@/server/auth/admin";
import { originAllowed } from "@/server/security/origin";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { email?: string; idToken?: string } | null;
  if (!body?.email) return NextResponse.json({ ok: false, message: "Sign-in is incomplete." }, { status: 400 });
  try {
    const session = await loginAdmin({ email: body.email, idToken: body.idToken, userAgent: request.headers.get("user-agent") ?? undefined });
    const response = NextResponse.json({ ok: true, role: session.role });
    for (const cookie of sessionCookie(session.sessionId, session.csrf)) response.headers.append("set-cookie", cookie);
    return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sign-in failed.";
    return NextResponse.json({ ok: false, message }, { status: 401 });
  }
}
