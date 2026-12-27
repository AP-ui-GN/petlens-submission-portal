import { NextResponse } from "next/server";
import { adminFromSession, csrfMatches, roleAllows } from "@/server/auth/admin";
import { originAllowed, redirectTo } from "@/server/security/origin";
import { createDatasetShare, revokeDatasetShare } from "@/server/services/shares";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  const admin = await adminFromSession(cookieValue(request, "petlens_admin"));
  if (!admin || !roleAllows(admin.role, "review")) return NextResponse.json({ ok: false, message: "Not allowed." }, { status: 403 });
  const form = await request.formData().catch(() => null);
  if (!csrfMatches(cookieValue(request, "petlens_csrf"), String(form?.get("csrf") ?? ""))) {
    return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  }
  try {
    if (String(form?.get("intent") ?? "") === "revoke") {
      await revokeDatasetShare(Number(form?.get("shareId")), admin.userId);
    } else {
      await createDatasetShare({
        email: String(form?.get("email") ?? ""),
        scopeType: String(form?.get("scopeType") ?? ""),
        scopeId: String(form?.get("scopeId") ?? ""),
        adminId: admin.userId,
      });
    }
    return redirectTo(request, "/admin/storage");
  } catch (error) {
    return NextResponse.json({ ok: false, message: error instanceof Error ? error.message : "The share was not saved." }, { status: 400 });
  }
}

function cookieValue(request: Request, name: string) {
  const header = request.headers.get("cookie") ?? "";
  const match = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}
