import { NextResponse } from "next/server";
import { adminFromSession, csrfMatches, roleAllows } from "@/server/auth/admin";
import { originAllowed } from "@/server/security/origin";
import { reviewVideo } from "@/server/services/review";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  const session = cookieValue(request, "petlens_admin");
  const admin = await adminFromSession(session);
  if (!admin || !roleAllows(admin.role, "review")) return NextResponse.json({ ok: false, message: "Not allowed." }, { status: 403 });
  if (!csrfMatches(cookieValue(request, "petlens_csrf"), request.headers.get("x-petlens-csrf") ?? undefined)) {
    return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as { videoId?: string; decision?: "approved" | "rejected" | "testing" | "on_hold"; reason?: string } | null;
  if (!body?.videoId || !body.decision) return NextResponse.json({ ok: false, message: "The review is incomplete." }, { status: 400 });
  try {
    const saved = await reviewVideo({ videoPublicId: body.videoId, decision: body.decision, reason: body.reason, adminId: admin.userId });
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
