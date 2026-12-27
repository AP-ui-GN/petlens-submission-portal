import { NextResponse } from "next/server";
import { adminFromSession, csrfMatches, roleAllows } from "@/server/auth/admin";
import { originAllowed, redirectTo } from "@/server/security/origin";
import { videoBelongsToSubmission } from "@/server/services/admin-scope";
import { reviewVideo } from "@/server/services/review";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  const session = cookieValue(request, "petlens_admin");
  const admin = await adminFromSession(session);
  if (!admin || !roleAllows(admin.role, "review")) return NextResponse.json({ ok: false, message: "Not allowed." }, { status: 403 });
  const contentType = request.headers.get("content-type") ?? "";
  const form = contentType.includes("application/json") ? null : await request.formData().catch(() => null);
  const json = form
    ? null
    : ((await request.json().catch(() => null)) as { videoId?: string; decision?: "approved" | "rejected" | "testing" | "on_hold"; reason?: string; csrf?: string; submission?: string } | null);
  const csrf = request.headers.get("x-petlens-csrf") ?? String(form?.get("csrf") ?? json?.csrf ?? "");
  if (!csrfMatches(cookieValue(request, "petlens_csrf"), csrf || undefined)) {
    return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  }
  const videoId = String(form?.get("videoId") ?? json?.videoId ?? "");
  const decision = String(form?.get("decision") ?? json?.decision ?? "") as "approved" | "rejected" | "testing" | "on_hold";
  const reason = String(form?.get("reason") ?? json?.reason ?? "");
  const submission = String(form?.get("submission") ?? json?.submission ?? "");
  if (!videoId || !["approved", "rejected", "testing", "on_hold"].includes(decision)) {
    return NextResponse.json({ ok: false, message: "The review is incomplete." }, { status: 400 });
  }
  if (!(await videoBelongsToSubmission(videoId, submission))) {
    return NextResponse.json({ ok: false, message: "That video does not belong to this submission." }, { status: 403 });
  }
  try {
    const saved = await reviewVideo({ videoPublicId: videoId, decision, reason, adminId: admin.userId });
    if (form) return redirectTo(request, `/admin?submission=${encodeURIComponent(submission)}`);
    return NextResponse.json({ ok: true, ...saved });
  } catch (error) {
    return NextResponse.json({ ok: false, message: error instanceof Error ? error.message : "The review was not saved." }, { status: 400 });
  }
}

function cookieValue(request: Request, name: string) {
  const header = request.headers.get("cookie") ?? "";
  const match = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}
