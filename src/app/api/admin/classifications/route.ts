import { NextResponse } from "next/server";
import { adminFromSession, csrfMatches, roleAllows } from "@/server/auth/admin";
import { originAllowed, redirectTo } from "@/server/security/origin";
import { reviewClassification } from "@/server/ai/review";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  const admin = await adminFromSession(cookieValue(request, "petlens_admin"));
  if (!admin || !roleAllows(admin.role, "review")) return NextResponse.json({ ok: false, message: "Not allowed." }, { status: 403 });
  const form = await request.formData().catch(() => null);
  if (!csrfMatches(cookieValue(request, "petlens_csrf"), String(form?.get("csrf") ?? ""))) {
    return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  }
  const videoId = String(form?.get("videoId") ?? "");
  const action = String(form?.get("action") ?? "") as "accept" | "correct" | "unusable" | "unknown";
  try {
    await reviewClassification({
      videoPublicId: videoId,
      action,
      cameraAngle: String(form?.get("cameraAngle") ?? ""),
      gait: String(form?.get("gait") ?? ""),
      notes: String(form?.get("notes") ?? ""),
      adminId: admin.userId,
    });
    return redirectTo(request, `/data-center/videos/${encodeURIComponent(videoId)}`);
  } catch (error) {
    return NextResponse.json({ ok: false, message: error instanceof Error ? error.message : "The classification was not saved." }, { status: 400 });
  }
}

function cookieValue(request: Request, name: string) {
  const header = request.headers.get("cookie") ?? "";
  const match = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}
