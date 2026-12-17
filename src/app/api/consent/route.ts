import { NextResponse } from "next/server";
import { currentConsentVersion, productionIntakeBlock } from "@/server/services/consent";
import { permissionsConfigured } from "@/server/services/permissions";

export const dynamic = "force-dynamic";

export async function GET() {
  const version = await currentConsentVersion();
  if (!version) return NextResponse.json({ ok: false, message: "Consent text is not available." }, { status: 503 });
  const configured = await permissionsConfigured();
  const intakeBlock = await productionIntakeBlock();
  return NextResponse.json({
    ok: true,
    versionId: version.id,
    versionLabel: version.versionLabel,
    body: version.bodyText,
    bodySha256: version.bodySha256,
    productionBlocked: version.productionBlocked,
    permissionsConfigured: configured,
    intakeBlocked: intakeBlock != null,
    message: intakeBlock,
  });
}
