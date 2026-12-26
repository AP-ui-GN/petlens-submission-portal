import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { adminFromSession, isAdministrativeRole } from "@/server/auth/admin";
import { portalAccountFromSession } from "@/server/auth/portal";
import { listCollections, listDataCenterFiles } from "@/server/services/data-center";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const cookieStore = await cookies();
  const admin = await adminFromSession(cookieStore.get("petlens_admin")?.value);
  const portal = await portalAccountFromSession(cookieStore.get("petlens_portal")?.value);
  if (!admin && !portal) return NextResponse.json({ ok: false, message: "Sign in to browse datasets." }, { status: 401 });
  const adminView = Boolean(admin && isAdministrativeRole(admin.role));
  const files = await listDataCenterFiles({
    q: url.searchParams.get("q") ?? undefined,
    collection: url.searchParams.get("collection") ?? undefined,
    kind: url.searchParams.get("kind") ?? undefined,
    cameraAngle: url.searchParams.get("cameraAngle") ?? undefined,
    gait: url.searchParams.get("gait") ?? undefined,
    breed: url.searchParams.get("breed") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    dog: url.searchParams.get("dog") ?? undefined,
    admin: adminView,
    accountEmail: adminView ? undefined : portal?.email,
  });
  return NextResponse.json({
    ok: true,
    collections: await listCollections(),
    files,
    scope: adminView ? "all" : "own",
  });
}
