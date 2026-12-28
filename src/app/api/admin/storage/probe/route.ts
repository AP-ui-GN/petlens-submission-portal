import { NextResponse } from "next/server";
import { adminFromSession, csrfMatches, isAdministrativeRole } from "@/server/auth/admin";
import { originAllowed, redirectTo } from "@/server/security/origin";
import { runStorageProbe } from "@/server/storage/connectivity";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  const admin = await adminFromSession(cookieValue(request, "petlens_admin"));
  if (!admin || !isAdministrativeRole(admin.role)) return NextResponse.json({ ok: false, message: "Not allowed." }, { status: 403 });
  const form = await request.formData().catch(() => null);
  if (!csrfMatches(cookieValue(request, "petlens_csrf"), String(form?.get("csrf") ?? ""))) {
    return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  }
  const result = await runStorageProbe();
  const params = new URLSearchParams({
    probe: result.status,
    ok: result.ok ? "1" : "0",
  });
  return redirectTo(request, `/admin/storage?${params.toString()}`);
}

function cookieValue(request: Request, name: string) {
  const header = request.headers.get("cookie") ?? "";
  const match = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}
