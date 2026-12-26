import { cookies } from "next/headers";
import { adminFromSession, isAdministrativeRole } from "@/server/auth/admin";
import { portalAccountFromSession } from "@/server/auth/portal";
import { listDataCenterFiles } from "@/server/services/data-center";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const cookieStore = await cookies();
  const admin = await adminFromSession(cookieStore.get("petlens_admin")?.value);
  const portal = await portalAccountFromSession(cookieStore.get("petlens_portal")?.value);
  if (!admin && !portal) return new Response("Sign in to export.", { status: 401 });
  const url = new URL(request.url);
  const adminView = Boolean(admin && isAdministrativeRole(admin.role));
  const files = await listDataCenterFiles({
    q: url.searchParams.get("q") ?? undefined,
    collection: url.searchParams.get("collection") ?? undefined,
    cameraAngle: url.searchParams.get("cameraAngle") ?? undefined,
    gait: url.searchParams.get("gait") ?? undefined,
    breed: url.searchParams.get("breed") ?? undefined,
    admin: adminView,
    accountEmail: adminView ? undefined : portal?.email,
  });
  const header = ["file_id", "kind", "filename", "submission_id", "organization", "collection", "camera_angle", "gait", "availability"];
  const lines = [header.join(",")];
  for (const file of files) {
    lines.push([
      file.public_id,
      file.kind,
      csv(file.original_filename),
      file.submission_id,
      csv(file.organization_name),
      file.collection_code,
      file.human_camera_angle || file.camera_angle_code || file.ai_camera_angle || "",
      file.human_gait || file.gait_type_code || file.ai_gait || "",
      file.availability,
    ].join(","));
  }
  return new Response(lines.join("\n"), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": "attachment; filename=\"petlens-data-center.csv\"",
    },
  });
}

function csv(value: unknown) {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}
