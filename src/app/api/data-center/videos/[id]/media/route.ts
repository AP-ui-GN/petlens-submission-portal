import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { adminFromSession, isAdministrativeRole } from "@/server/auth/admin";
import { portalAccountFromSession } from "@/server/auth/portal";
import { videoDetail } from "@/server/services/data-center";
import { currentStorage } from "@/server/storage/runtime";
import { HISTORICAL_FILE_UNAVAILABLE, isHistoricalProvider } from "@/server/storage/download";
import { getPool } from "@/server/db/pool";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const cookieStore = await cookies();
  const admin = await adminFromSession(cookieStore.get("petlens_admin")?.value);
  const portal = await portalAccountFromSession(cookieStore.get("petlens_portal")?.value);
  if (!admin && !portal) return new NextResponse("Sign in to view this file.", { status: 401 });
  const adminView = Boolean(admin && isAdministrativeRole(admin.role));
  const video = await videoDetail(id, { admin: adminView, accountEmail: adminView ? undefined : portal?.email });
  if (!video?.provider_object_id) return new NextResponse("The file is not available.", { status: 404 });
  if (isHistoricalProvider(video.provider)) return new NextResponse(HISTORICAL_FILE_UNAVAILABLE, { status: 409 });
  const storage = currentStorage();
  const stream = await storage.openRead({ provider: String(video.provider ?? storage.name), id: String(video.provider_object_id) });
  await getPool().query(
    `INSERT INTO download_events (actor_type, actor_id, video_public_id, submission_public_id)
     VALUES ($1, $2, $3, $4)`,
    [admin ? "admin" : "portal", String(admin?.userId ?? portal?.accountId ?? ""), id, String(video.submission_id)],
  );
  return new NextResponse(stream, {
    headers: {
      "cache-control": "private, no-store",
      "content-type": String(video.mime_type || "video/mp4"),
      "content-disposition": `inline; filename="${String(video.original_filename ?? id).replaceAll('"', "")}"`,
    },
  });
}
