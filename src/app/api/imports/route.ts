import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { adminFromSession, isAdministrativeRole } from "@/server/auth/admin";
import { originAllowed } from "@/server/security/origin";
import { importManifestPackage } from "@/server/services/imports";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  const admin = await adminFromSession((await cookies()).get("petlens_admin")?.value);
  if (!admin || !isAdministrativeRole(admin.role)) {
    return NextResponse.json({ ok: false, message: "Administrator sign-in is required." }, { status: 403 });
  }
  try {
    const form = await request.formData();
    const archive = form.get("archive");
    const manifest = String(form.get("manifest") ?? "");
    const organizationName = String(form.get("organizationName") ?? "");
    if (!(archive instanceof File)) throw new Error("Attach a ZIP package.");
    const result = await importManifestPackage({
      organizationName,
      manifestText: manifest,
      archiveBytes: Buffer.from(await archive.arrayBuffer()),
      adminId: admin.userId,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return NextResponse.json({ ok: false, message: error instanceof Error ? error.message : "The import failed." }, { status: 400 });
  }
}
