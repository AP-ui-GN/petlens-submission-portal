import { NextResponse } from "next/server";
import { adminFromSession, csrfMatches, roleAllows } from "@/server/auth/admin";
import { originAllowed, redirectTo } from "@/server/security/origin";
import { recordBelongsToSubmission } from "@/server/services/admin-scope";
import { softDeleteRecord } from "@/server/services/identity";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  const admin = await adminFromSession(cookieValue(request, "petlens_admin"));
  if (!admin || !roleAllows(admin.role, "review")) return NextResponse.json({ ok: false, message: "Not allowed." }, { status: 403 });
  const form = await request.formData().catch(() => null);
  const csrf = request.headers.get("x-petlens-csrf") ?? String(form?.get("csrf") ?? "");
  if (!csrfMatches(cookieValue(request, "petlens_csrf"), csrf || undefined)) {
    return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  }
  const kind = String(form?.get("kind") ?? "");
  const publicId = String(form?.get("publicId") ?? "");
  const submission = String(form?.get("submission") ?? "");
  if ((kind !== "video" && kind !== "document") || !publicId) {
    return NextResponse.json({ ok: false, message: "The record is missing." }, { status: 400 });
  }
  if (!(await recordBelongsToSubmission(kind, publicId, submission))) {
    return NextResponse.json({ ok: false, message: "That record does not belong to this submission." }, { status: 403 });
  }
  try {
    await softDeleteRecord({ kind, publicId, adminId: admin.userId });
  } catch (error) {
    return NextResponse.json({ ok: false, message: error instanceof Error ? error.message : "The record was not removed." }, { status: 400 });
  }
  if (form) return redirectTo(request, `/admin?submission=${encodeURIComponent(submission)}`);
  return NextResponse.json({ ok: true });
}

function cookieValue(request: Request, name: string) {
  const header = request.headers.get("cookie") ?? "";
  const match = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}
