import { endAdminSession, clearedSessionCookies, csrfMatches } from "@/server/auth/admin";
import { originAllowed, redirectTo } from "@/server/security/origin";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return Response.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  const form = await request.formData().catch(() => null);
  const csrf = request.headers.get("x-petlens-csrf") ?? String(form?.get("csrf") ?? "");
  if (!csrfMatches(cookieValue(request, "petlens_csrf"), csrf || undefined)) {
    return Response.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  }
  await endAdminSession(cookieValue(request, "petlens_admin"));
  const response = redirectTo(request, "/admin");
  for (const cookie of clearedSessionCookies()) response.headers.append("set-cookie", cookie);
  return response;
}

function cookieValue(request: Request, name: string) {
  const header = request.headers.get("cookie") ?? "";
  const match = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}
