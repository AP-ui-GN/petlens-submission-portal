import { NextResponse } from "next/server";
import { adminFromSession, roleAllows } from "@/server/auth/admin";
import { createApiToken, revokeApiToken } from "@/server/auth/api-tokens";
import { problem, requireScope } from "@/server/auth/request";
import { getPool } from "@/server/db/pool";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const auth = await requireScope(request, "tokens:manage");
  if (!auth.principal || !roleAllows(auth.principal.role, "tokens")) return auth.response ?? NextResponse.json(problem(403, "Not allowed."), { status: 403 });
  const body = (await request.json().catch(() => null)) as { name?: string; scopes?: string[]; days?: number } | null;
  if (!body?.name || !Array.isArray(body.scopes)) return NextResponse.json(problem(400, "The token request is incomplete.", "invalid"), { status: 400 });
  const created = await createApiToken({ userId: auth.principal.userId, name: body.name, scopes: body.scopes, days: body.days });
  return NextResponse.json({ id: created.id, token: created.token, prefix: created.prefix, expiresAt: created.expiresAt });
}

export async function GET(request: Request) {
  const session = await adminFromRequest(request);
  if (!session || session.role !== "owner") return NextResponse.json(problem(403, "Not allowed."), { status: 403 });
  const rows = await getPool().query("SELECT id, name, prefix, scopes, expires_at, last_used_at, revoked_at FROM api_tokens WHERE user_id = $1 ORDER BY id", [
    session.userId,
  ]);
  return NextResponse.json({ data: rows.rows });
}

export async function DELETE(request: Request) {
  const auth = await requireScope(request, "tokens:manage");
  if (!auth.principal) return auth.response;
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id)) return NextResponse.json(problem(400, "The token id is missing.", "invalid"), { status: 400 });
  await revokeApiToken(id);
  return NextResponse.json({ ok: true });
}

async function adminFromRequest(request: Request) {
  const header = request.headers.get("cookie") ?? "";
  const match = header.split(";").map((part) => part.trim()).find((part) => part.startsWith("petlens_admin="));
  const sessionId = match ? decodeURIComponent(match.slice("petlens_admin=".length)) : undefined;
  return adminFromSession(sessionId);
}
