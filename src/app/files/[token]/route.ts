import { NextResponse } from "next/server";
import { readGoogleConfig } from "@/server/google/config";
import { GoogleDriveStorage } from "@/server/storage/adapters/google-drive";
import { authorizeFileRequest } from "@/server/services/access";
import { getPool } from "@/server/db/pool";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  const authorized = await authorizeFileRequest(token);
  if (!authorized.ok) return new NextResponse(authorized.message, { status: authorized.status });
  const payload = authorized.payload;
  const video = await getPool().query<{ original_filename: string | null; size_bytes: string | null; provider_object_id: string | null }>(
    `SELECT so.original_filename, so.size_bytes::text, so.provider_object_id
     FROM videos v LEFT JOIN storage_objects so ON so.id = v.storage_object_id
     WHERE v.public_id = $1`,
    [payload.videoPublicId],
  );
  const row = video.rows[0];
  if (!row?.provider_object_id) return new NextResponse("The file is not available.", { status: 404 });
  const config = readGoogleConfig();
  if (!config) return new NextResponse("Google Drive is not connected. The file was not downloaded.", { status: 503 });
  const rangeHeader = request.headers.get("range");
  const size = Number(row.size_bytes ?? 0);
  const range = rangeHeader?.startsWith("bytes=") ? parseRange(rangeHeader, size) : undefined;
  const provider = new GoogleDriveStorage(config, fetch);
  const stream = await provider.openRead({ provider: "gdrive", id: row.provider_object_id }, range);
  await getPool().query(
    `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id) VALUES ('api_token', $1, 'video.stream', 'video', $2)`,
    [payload.principal, payload.videoPublicId],
  );
  return new NextResponse(stream, {
    status: range ? 206 : 200,
    headers: {
      "cache-control": "private, no-store",
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="${(row.original_filename ?? payload.videoPublicId).replaceAll('"', "")}"`,
      ...(range ? { "content-range": `bytes ${range.start}-${range.end}/${size}` } : {}),
    },
  });
}

function parseRange(header: string, size: number) {
  const match = /^bytes=(\d+)-(\d*)$/.exec(header);
  if (!match) return undefined;
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : Math.max(size - 1, start);
  if (start > end) return undefined;
  return { start, end };
}
