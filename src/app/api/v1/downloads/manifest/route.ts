import { NextResponse } from "next/server";
import { problem, requireScope } from "@/server/auth/request";
import { listVideos, signDownload } from "@/server/services/exports";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const auth = await requireScope(request, "videos:download");
  if (!auth.principal) return auth.response;
  const body = (await request.json().catch(() => null)) as { filter?: { breed?: string[]; gait_type?: string[]; review_status?: string[] }; max_files?: number } | null;
  const page = await listVideos(
    {
      breed: body?.filter?.breed?.[0],
      gaitType: body?.filter?.gait_type?.[0],
      reviewStatus: auth.principal.role === "dataset_user" ? "approved" : body?.filter?.review_status?.[0],
      datasetOnly: auth.principal.role === "dataset_user",
      accessUserId: auth.principal.role === "dataset_user" ? auth.principal.userId : undefined,
      limit: Math.min(body?.max_files ?? 500, 500),
    },
    false,
  );
  const files = page.data
    .filter((row) => row.review_status === "approved" || auth.principal?.role !== "dataset_user")
    .map((row) => {
      const signed = signDownload(String(row.id), `token:${auth.principal?.tokenId}`);
      return { video_id: row.id, filename: row.original_filename, sha256: row.sha256, url: `/files/${signed.token}`, expires_at: signed.expiresAt };
    });
  if (files.length === 0) return NextResponse.json(problem(404, "No videos matched.", "not_found"), { status: 404 });
  return NextResponse.json({ files });
}
