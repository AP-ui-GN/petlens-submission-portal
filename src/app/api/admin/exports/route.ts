import { NextResponse } from "next/server";
import { adminFromSession, isAdministrativeRole, roleAllows } from "@/server/auth/admin";
import { originAllowed } from "@/server/security/origin";
import { listVideos, videosToCsv } from "@/server/services/exports";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!originAllowed(request) || crossSiteExport(request)) {
    return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  }
  const header = request.headers.get("cookie") ?? "";
  const match = header.split(";").map((part) => part.trim()).find((part) => part.startsWith("petlens_admin="));
  const sessionId = match ? decodeURIComponent(match.slice("petlens_admin=".length)) : undefined;
  const admin = await adminFromSession(sessionId);
  if (!admin || !isAdministrativeRole(admin.role) || !roleAllows(admin.role, "export")) {
    return NextResponse.json({ ok: false, message: "Not allowed." }, { status: 403 });
  }
  const includePii = new URL(request.url).searchParams.get("pii") === "1" && roleAllows(admin.role, "pii");
  const approvedOnly = new URL(request.url).searchParams.get("approved") === "1";
  const page = await listVideos({ limit: 500, reviewStatus: approvedOnly ? "approved" : undefined }, includePii);
  const format = new URL(request.url).searchParams.get("format");
  if (format === "json") {
    return NextResponse.json({ data: page.data });
  }
  return new NextResponse(videosToCsv(page.data as Array<Record<string, unknown>>), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=videos.csv" },
  });
}

function crossSiteExport(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  return site === "cross-site" || site === "same-site";
}
