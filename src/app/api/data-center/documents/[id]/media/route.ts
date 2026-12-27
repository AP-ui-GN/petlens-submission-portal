import { NextResponse } from "next/server";
import { dataCenterScopeFromCookies } from "@/server/services/data-center-access";
import { documentDetail } from "@/server/services/data-center";
import { currentStorage } from "@/server/storage/runtime";
import { HISTORICAL_FILE_UNAVAILABLE, isHistoricalProvider } from "@/server/storage/download";
import { getPool } from "@/server/db/pool";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const scope = await dataCenterScopeFromCookies();
  if (!scope) return new NextResponse("Sign in to view this file.", { status: 401 });
  const document = await documentDetail(id, scope);
  if (!document?.provider_object_id) return new NextResponse("The file is not available.", { status: 404 });
  if (isHistoricalProvider(document.provider)) return new NextResponse(HISTORICAL_FILE_UNAVAILABLE, { status: 409 });
  const storage = currentStorage();
  const stream = await storage.openRead({ provider: String(document.provider ?? storage.name), id: String(document.provider_object_id) });
  await getPool().query(
    `INSERT INTO download_events (actor_type, actor_id, video_public_id, submission_public_id)
     VALUES ($1, $2, $3, $4)`,
    [scope.kind === "portal" ? "portal" : "admin", String(scope.kind === "portal" ? scope.accountId : scope.kind === "all" ? scope.adminId : scope.userId), id, String(document.submission_id)],
  );
  return new NextResponse(stream, {
    headers: {
      "cache-control": "private, no-store",
      "content-type": String(document.mime_type || "application/octet-stream"),
      "content-disposition": `attachment; filename="${String(document.original_filename ?? id).replaceAll('"', "")}"`,
    },
  });
}
