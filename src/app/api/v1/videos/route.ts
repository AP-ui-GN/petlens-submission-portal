import { NextResponse } from "next/server";
import { requireScope } from "@/server/auth/request";
import { listVideos } from "@/server/services/exports";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireScope(request, "videos:read");
  if (!auth.principal) return auth.response;
  const url = new URL(request.url);
  const includePii = auth.principal.scopes.includes("pii:read") && url.searchParams.get("pii") === "1";
  const page = await listVideos(
    {
      breed: url.searchParams.get("breed") ?? undefined,
      gaitType: url.searchParams.get("gait_type") ?? undefined,
      surface: url.searchParams.get("surface") ?? undefined,
      reviewStatus: auth.principal.role === "dataset_user" ? "approved" : (url.searchParams.get("review_status") ?? undefined),
      datasetOnly: auth.principal.role === "dataset_user",
      accessUserId: auth.principal.role === "dataset_user" ? auth.principal.userId : undefined,
      submission: url.searchParams.get("submission") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 100),
      cursor: url.searchParams.get("cursor") ?? undefined,
    },
    includePii,
  );
  return NextResponse.json(page);
}
