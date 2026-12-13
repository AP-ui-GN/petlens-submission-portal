import { NextResponse } from "next/server";
import { getPool } from "@/server/db/pool";
import { readGoogleConfig } from "@/server/google/config";
import { validateRuntimeEnv } from "@/server/env";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await getPool().query("SELECT 1");
  } catch {
    return NextResponse.json({ ok: false, database: "down", storage: "unknown" }, { status: 503 });
  }
  const environment = validateRuntimeEnv();
  const storage = readGoogleConfig() ? "configured" : "not-configured";
  if (!environment.ok || storage !== "configured") {
    return NextResponse.json({ ok: false, database: "ok", storage, missing: environment.missing }, { status: 503 });
  }
  return NextResponse.json({ ok: true, database: "ok", storage, missing: [] });
}
