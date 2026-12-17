import { NextResponse } from "next/server";
import { adminFromSession, csrfMatches, roleAllows } from "@/server/auth/admin";
import { originAllowed, redirectTo } from "@/server/security/origin";
import { requeueFailedJob } from "@/server/jobs/queue";
import { getPool } from "@/server/db/pool";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  const admin = await adminFromSession(cookieValue(request, "petlens_admin"));
  if (!admin || !roleAllows(admin.role, "review")) return NextResponse.json({ ok: false, message: "Not allowed." }, { status: 403 });
  const form = await request.formData().catch(() => null);
  if (!csrfMatches(cookieValue(request, "petlens_csrf"), String(form?.get("csrf") ?? request.headers.get("x-petlens-csrf") ?? ""))) {
    return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  }
  const id = Number(form?.get("id") ?? new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ ok: false, message: "The job is missing." }, { status: 400 });
  const retried = await requeueFailedJob(id);
  await getPool().query(
    `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, after)
     VALUES ('admin', $1, 'job.retry', 'job', $2, $3::jsonb)`,
    [String(admin.userId), String(id), JSON.stringify({ retried })],
  );
  const submission = String(form?.get("submission") ?? "");
  if (form) return redirectTo(request, `/admin?submission=${encodeURIComponent(submission)}`);
  return NextResponse.json({ ok: retried });
}

function cookieValue(request: Request, name: string) {
  const header = request.headers.get("cookie") ?? "";
  const match = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}
