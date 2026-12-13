import { NextResponse } from "next/server";
import { currentConsentVersion } from "@/server/services/consent";

export const dynamic = "force-dynamic";

export async function GET() {
  const version = await currentConsentVersion();
  if (!version) return NextResponse.json({ ok: false, message: "Consent text is not available." }, { status: 503 });
  return NextResponse.json({
    ok: true,
    versionId: version.id,
    versionLabel: version.versionLabel,
    body: version.bodyText,
    bodySha256: version.bodySha256,
    productionBlocked: version.productionBlocked,
  });
}
