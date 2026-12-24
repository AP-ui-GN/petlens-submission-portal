import { NextResponse } from "next/server";
import { adminFromSession, csrfMatches, roleAllows } from "@/server/auth/admin";
import { getPool } from "@/server/db/pool";
import { originAllowed, redirectTo } from "@/server/security/origin";
import { dogEntryBelongsToSubmission } from "@/server/services/admin-scope";
import { confirmDogLink, undoDogLink } from "@/server/services/identity";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  const admin = await adminFromSession(cookieValue(request, "petlens_admin"));
  if (!admin || !roleAllows(admin.role, "link")) return NextResponse.json({ ok: false, message: "Not allowed." }, { status: 403 });
  const contentType = request.headers.get("content-type") ?? "";
  const form = contentType.includes("application/json") ? null : await request.formData().catch(() => null);
  const json = form
    ? null
    : ((await request.json().catch(() => null)) as { entryId?: number; candidateDogId?: number; candidateDogPublicId?: string; undo?: boolean; csrf?: string; submission?: string; action?: string } | null);
  const csrf = request.headers.get("x-petlens-csrf") ?? String(form?.get("csrf") ?? json?.csrf ?? "");
  if (!csrfMatches(cookieValue(request, "petlens_csrf"), csrf || undefined)) {
    return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  }
  const entryId = Number(form?.get("entryId") ?? json?.entryId);
  const undo = json?.undo === true || String(form?.get("action") ?? "") === "undo";
  const submission = String(form?.get("submission") ?? json?.submission ?? "");
  if (!Number.isInteger(entryId) || entryId <= 0) return NextResponse.json({ ok: false, message: "The dog link is incomplete." }, { status: 400 });
  if (!(await dogEntryBelongsToSubmission(entryId, submission))) {
    return NextResponse.json({ ok: false, message: "That dog entry does not belong to this submission." }, { status: 403 });
  }
  try {
    if (undo) {
      await undoDogLink(entryId, admin.userId);
      if (form) return redirectTo(request, `/admin?submission=${encodeURIComponent(submission)}`);
      return NextResponse.json({ ok: true, undone: true });
    }
    const candidateDogId = await resolveCandidate(String(form?.get("candidateDogPublicId") ?? json?.candidateDogPublicId ?? ""), json?.candidateDogId);
    if (!candidateDogId) return NextResponse.json({ ok: false, message: "The dog link is incomplete." }, { status: 400 });
    const linked = await confirmDogLink(entryId, candidateDogId, admin.userId);
    if (form) return redirectTo(request, `/admin?submission=${encodeURIComponent(submission)}`);
    return NextResponse.json({ ok: true, ...linked });
  } catch (error) {
    return NextResponse.json({ ok: false, message: error instanceof Error ? error.message : "The link was not saved." }, { status: 400 });
  }
}

async function resolveCandidate(publicId: string, numericId?: number) {
  if (numericId && Number.isInteger(numericId)) return numericId;
  const trimmed = publicId.trim();
  if (!trimmed) return null;
  const row = await getPool().query<{ id: string }>("SELECT id::text FROM dogs WHERE public_id = $1", [trimmed]);
  return row.rows[0] ? Number(row.rows[0].id) : null;
}

function cookieValue(request: Request, name: string) {
  const header = request.headers.get("cookie") ?? "";
  const match = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}
