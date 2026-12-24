import { NextResponse } from "next/server";
import { getPool } from "@/server/db/pool";
import { readGoogleConfig } from "@/server/google/config";
import { missingGoogleEnv, validateRuntimeEnv } from "@/server/env";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await getPool().query("SELECT 1");
  } catch {
    return NextResponse.json({ ok: false, database: "down", storage: "unknown" }, { status: 503 });
  }
  const environment = validateRuntimeEnv();
  const googleMissing = missingGoogleEnv();
  const storage = readGoogleConfig() && googleMissing.length === 0 ? "configured" : "not-configured";
  const missing = [...new Set([...environment.missing, ...googleMissing])];
  if (!environment.ok || storage !== "configured") {
    return NextResponse.json({ ok: false, database: "ok", storage, missing, forbidden: environment.forbidden }, { status: 503 });
  }
  return NextResponse.json({ ok: true, database: "ok", storage, missing: [], forbidden: [] });
}
