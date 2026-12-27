import { NextResponse } from "next/server";
import { adminFromSession, csrfMatches } from "@/server/auth/admin";
import { hashPassword, passwordProblem, verifyPassword } from "@/server/auth/password";
import { getPool } from "@/server/db/pool";
import { originAllowed, redirectTo } from "@/server/security/origin";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  const admin = await adminFromSession(cookieValue(request, "petlens_admin"));
  if (!admin) return NextResponse.json({ ok: false, message: "Administrator sign-in is required." }, { status: 401 });
  const form = await request.formData().catch(() => null);
  if (!csrfMatches(cookieValue(request, "petlens_csrf"), String(form?.get("csrf") ?? ""))) {
    return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  }
  const current = String(form?.get("currentPassword") ?? "");
  const next = String(form?.get("newPassword") ?? "");
  const problem = passwordProblem(next);
  if (problem) return NextResponse.json({ ok: false, message: problem }, { status: 400 });
  if (next === "petlens123") return NextResponse.json({ ok: false, message: "Choose a different password." }, { status: 400 });
  const row = await getPool().query<{ password_hash: string | null }>("SELECT password_hash FROM admin_users WHERE id = $1", [admin.userId]);
  if (!(await verifyPassword(current, row.rows[0]?.password_hash))) {
    return NextResponse.json({ ok: false, message: "The current password was not accepted." }, { status: 401 });
  }
  await getPool().query(
    "UPDATE admin_users SET password_hash = $2, must_change_password = false WHERE id = $1",
    [admin.userId, await hashPassword(next)],
  );
  await getPool().query(
    `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id)
     VALUES ('admin', $1, 'admin.password_change', 'admin_user', $1)`,
    [String(admin.userId)],
  );
  return redirectTo(request, "/admin");
}

function cookieValue(request: Request, name: string) {
  const header = request.headers.get("cookie") ?? "";
  const match = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}
