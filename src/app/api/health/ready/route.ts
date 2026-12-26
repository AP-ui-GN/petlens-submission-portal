import { NextResponse } from "next/server";
import { getPool } from "@/server/db/pool";
import { missingStorageEnv, storageReady } from "@/server/storage/config";
import { validateRuntimeEnv } from "@/server/env";
import { storageUsage } from "@/server/storage/quota";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await getPool().query("SELECT 1");
  } catch {
    return NextResponse.json({ ok: false, database: "down", storage: "unknown" }, { status: 503 });
  }
  const environment = validateRuntimeEnv();
  const storageMissing = process.env.PETLENS_ENV === "production" ? missingStorageEnv() : [];
  const storage = storageReady() ? "configured" : "not-configured";
  const missing = [...new Set([...environment.missing, ...storageMissing])];
  if (!environment.ok || storage !== "configured") {
    return NextResponse.json({ ok: false, database: "ok", storage, missing, forbidden: environment.forbidden }, { status: 503 });
  }
  const usage = await storageUsage().catch(() => null);
  return NextResponse.json({ ok: true, database: "ok", storage, missing: [], forbidden: [], usage });
}
