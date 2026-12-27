import { NextResponse } from "next/server";
import { adminFromSession, isAdministrativeRole, roleAllows } from "@/server/auth/admin";
import { originAllowed } from "@/server/security/origin";
import { listVideos, streamVideosCsv } from "@/server/services/exports";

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
  const params = new URL(request.url).searchParams;
  const format = params.get("format");
  if (format === "json") {
    const page = await listVideos(
      { limit: 500, cursor: params.get("cursor") ?? undefined, reviewStatus: approvedOnly ? "approved" : undefined },
      includePii,
    );
    return NextResponse.json(page);
  }
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        await streamVideosCsv({ reviewStatus: approvedOnly ? "approved" : undefined }, includePii, (chunk) => {
          controller.enqueue(encoder.encode(chunk));
        });
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=videos.csv" },
  });
}

function crossSiteExport(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  return site === "cross-site" || site === "same-site";
}
