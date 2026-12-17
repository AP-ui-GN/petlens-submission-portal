import { NextResponse } from "next/server";
import { problem, requireScope } from "@/server/auth/request";
import { grantAllows } from "@/server/services/access";
import { datasetVideoAllowed, signDownload } from "@/server/services/exports";
import { getPool } from "@/server/db/pool";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireScope(request, "videos:download");
  if (!auth.principal) return auth.response;
  const { id } = await context.params;
  const allowed = await datasetVideoAllowed(id, {});
  if (auth.principal.role === "dataset_user" && (!allowed || !(await grantAllows(auth.principal.userId, allowed)))) {
    return NextResponse.json(problem(404, "The video is not available.", "not_found"), { status: 404 });
  }
  if (!allowed && auth.principal.role !== "owner" && auth.principal.role !== "admin" && auth.principal.role !== "reviewer") {
    return NextResponse.json(problem(404, "The video is not available.", "not_found"), { status: 404 });
  }
  const signed = signDownload(id, `token:${auth.principal.tokenId}`);
  await getPool().query(
    `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id) VALUES ('api_token', $1, 'video.download', 'video', $2)`,
    [String(auth.principal.tokenId), id],
  );
  return NextResponse.json({
    video_id: id,
    filename: allowed?.original_filename ?? id,
    size_bytes: allowed?.size_bytes ? Number(allowed.size_bytes) : null,
    url: `/files/${signed.token}`,
    expires_at: signed.expiresAt,
  });
}
