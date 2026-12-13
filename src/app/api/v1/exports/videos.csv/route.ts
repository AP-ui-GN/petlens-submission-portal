import { NextResponse } from "next/server";
import { requireScope } from "@/server/auth/request";
import { listVideos, videosToCsv } from "@/server/services/exports";
import { getPool } from "@/server/db/pool";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireScope(request, "exports:create");
  if (!auth.principal) return auth.response;
  const includePii = auth.principal.scopes.includes("pii:read");
  const page = await listVideos({ reviewStatus: auth.principal.role === "dataset_user" ? "approved" : undefined, limit: 500 }, includePii);
  await getPool().query(
    `INSERT INTO dataset_exports (requested_by, token_id, kind, include_pii, row_count, status, completed_at)
     VALUES ($1, $2, 'csv', $3, $4, 'completed', now())`,
    [auth.principal.userId, auth.principal.tokenId, includePii, page.data.length],
  );
  return new NextResponse(videosToCsv(page.data as Array<Record<string, unknown>>), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=videos.csv" },
  });
}
