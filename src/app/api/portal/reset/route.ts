import { NextResponse } from "next/server";
import { issuePasswordReset, resetPassword } from "@/server/auth/recovery";
import { originAllowed, publicAppPath } from "@/server/security/origin";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  const form = await request.formData().catch(() => null);
  const intent = String(form?.get("intent") ?? "");
  try {
    if (intent === "request") {
      const issued = await issuePasswordReset(String(form?.get("email") ?? ""), "portal");
      return NextResponse.json({
        ok: true,
        message: "If that account exists, a reset token was created.",
        ...(process.env.PETLENS_ENV === "production" ? {} : {
          token: issued.issued ? issued.token : undefined,
          resetUrl: issued.issued ? publicAppPath(`/researcher/reset?token=${encodeURIComponent(issued.token)}`) : undefined,
        }),
      });
    }
    await resetPassword({
      token: String(form?.get("token") ?? ""),
      password: String(form?.get("password") ?? ""),
      kind: "portal",
    });
    return NextResponse.json({ ok: true, message: "The password was updated. Sign in again." });
  } catch (error) {
    return NextResponse.json({ ok: false, message: error instanceof Error ? error.message : "The password was not reset." }, { status: 400 });
  }
}
