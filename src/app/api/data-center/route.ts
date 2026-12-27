import { NextResponse } from "next/server";
import { dataCenterScopeFromCookies } from "@/server/services/data-center-access";
import { listCollections, listDataCenterFiles } from "@/server/services/data-center";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const scope = await dataCenterScopeFromCookies();
  if (!scope) return NextResponse.json({ ok: false, message: "Sign in to browse datasets." }, { status: 401 });
  const files = await listDataCenterFiles({
    q: url.searchParams.get("q") ?? undefined,
    collection: url.searchParams.get("collection") ?? undefined,
    kind: url.searchParams.get("kind") ?? undefined,
    cameraAngle: url.searchParams.get("cameraAngle") ?? undefined,
    gait: url.searchParams.get("gait") ?? undefined,
    breed: url.searchParams.get("breed") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    dog: url.searchParams.get("dog") ?? undefined,
    scope,
  });
  return NextResponse.json({
    ok: true,
    collections: await listCollections(),
    files,
    scope: scope.kind === "all" ? "all" : scope.kind === "dataset" ? "granted" : "own",
  });
}
