import { NextResponse } from "next/server";
import { dataCenterScopeFromCookies } from "@/server/services/data-center-access";
import { videoDetail } from "@/server/services/data-center";
import { currentStorage } from "@/server/storage/runtime";
import { getPool } from "@/server/db/pool";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const scope = await dataCenterScopeFromCookies();
  if (!scope) return new NextResponse("Sign in to view this file.", { status: 401 });
  const video = await videoDetail(id, scope);
  if (!video) return new NextResponse("The file is not available.", { status: 404 });
  const row = await getPool().query<{ thumbnail_object_key: string | null }>(
    "SELECT thumbnail_object_key FROM videos WHERE public_id = $1",
    [id],
  );
  const key = row.rows[0]?.thumbnail_object_key;
  if (!key) return new NextResponse("The thumbnail is not available.", { status: 404 });
  const storage = currentStorage();
  const stream = await storage.openRead({ provider: storage.name, id: key });
  return new NextResponse(stream, {
    headers: {
      "content-type": "image/jpeg",
      "cache-control": "private, no-store",
    },
  });
}
