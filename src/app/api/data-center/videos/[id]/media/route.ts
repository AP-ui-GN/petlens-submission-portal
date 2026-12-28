import { NextResponse } from "next/server";
import { parseByteRange } from "@/lib/content-range";
import { dataCenterScopeFromCookies } from "@/server/services/data-center-access";
import { videoDetail } from "@/server/services/data-center";
import { currentStorage } from "@/server/storage/runtime";
import { HISTORICAL_FILE_UNAVAILABLE, isHistoricalProvider } from "@/server/storage/download";
import { getPool } from "@/server/db/pool";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const scope = await dataCenterScopeFromCookies();
  if (!scope) return new NextResponse("Sign in to view this file.", { status: 401 });
  const video = await videoDetail(id, scope);
  if (!video?.provider_object_id) return new NextResponse("The file is not available.", { status: 404 });
  if (isHistoricalProvider(video.provider)) return new NextResponse(HISTORICAL_FILE_UNAVAILABLE, { status: 409 });
  const size = Number(video.size_bytes ?? 0);
  const range = parseByteRange(request.headers.get("range"), size);
  const storage = currentStorage();
  const stream = await storage.openRead(
    { provider: String(video.provider ?? storage.name), id: String(video.provider_object_id) },
    range,
  );
  await getPool().query(
    `INSERT INTO download_events (actor_type, actor_id, video_public_id, submission_public_id)
     VALUES ($1, $2, $3, $4)`,
    [scope.kind === "portal" ? "portal" : "admin", String(scope.kind === "portal" ? scope.accountId : scope.kind === "all" ? scope.adminId : scope.userId), id, String(video.submission_id)],
  );
  const download = new URL(request.url).searchParams.get("download") === "1";
  const filename = String(video.original_filename ?? id).replaceAll('"', "");
  return new NextResponse(stream, {
    status: range ? 206 : 200,
    headers: {
      "cache-control": "private, no-store",
      "accept-ranges": "bytes",
      "content-type": String(video.mime_type || "video/mp4"),
      "content-disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
      ...(range
        ? {
            "content-range": `bytes ${range.start}-${range.end}/${size}`,
            "content-length": String(range.end - range.start + 1),
          }
        : size > 0
          ? { "content-length": String(size) }
          : {}),
    },
  });
}
