import { NextResponse } from "next/server";
import { adminFromSession, csrfMatches, roleAllows } from "@/server/auth/admin";
import { originAllowed } from "@/server/security/origin";
import { confirmDogLink, undoDogLink } from "@/server/services/identity";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  const admin = await adminFromSession(cookieValue(request, "petlens_admin"));
  if (!admin || !roleAllows(admin.role, "link")) return NextResponse.json({ ok: false, message: "Not allowed." }, { status: 403 });
  if (!csrfMatches(cookieValue(request, "petlens_csrf"), request.headers.get("x-petlens-csrf") ?? undefined)) {
    return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as { entryId?: number; candidateDogId?: number; undo?: boolean } | null;
  if (!body?.entryId) return NextResponse.json({ ok: false, message: "The dog link is incomplete." }, { status: 400 });
  try {
    if (body.undo) {
      await undoDogLink(body.entryId, admin.userId);
      return NextResponse.json({ ok: true, undone: true });
    }
    if (!body.candidateDogId) return NextResponse.json({ ok: false, message: "The dog link is incomplete." }, { status: 400 });
    const linked = await confirmDogLink(body.entryId, body.candidateDogId, admin.userId);
    return NextResponse.json({ ok: true, ...linked });
  } catch (error) {
    return NextResponse.json({ ok: false, message: error instanceof Error ? error.message : "The link was not saved." }, { status: 400 });
  }
}

function cookieValue(request: Request, name: string) {
  const header = request.headers.get("cookie") ?? "";
  const match = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}
