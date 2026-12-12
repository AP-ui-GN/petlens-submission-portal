import { NextResponse } from "next/server";
import { classifyDatasetFile } from "@/lib/research-files";
import { readUploadLimits } from "@/lib/limits";
import { originAllowed, rateLimit } from "@/server/rate-limit";
import { readGoogleConfig, connectionCheck } from "@/server/google/config";
import { findSubmissionFolder, requestAccessToken, submissionByteTotal } from "@/server/google/submit";
import { getDatabase } from "@/server/db";
import { listUploads, publicUpload, reserveUpload } from "@/server/uploads/sessions";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The upload was rejected." }, { status: 403 });
  const submissionId = new URL(request.url).searchParams.get("submissionId") ?? "";
  if (!/^SUB-[A-F0-9]{12}$/.test(submissionId)) {
    return NextResponse.json({ ok: false, message: "The submission id is missing." }, { status: 400 });
  }
  return NextResponse.json({ ok: true, uploads: listUploads(getDatabase(), submissionId).map(publicUpload) });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The upload was rejected." }, { status: 403 });
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!rateLimit(`upload-start:${ip}`, 120, 60_000)) {
    return NextResponse.json({ ok: false, message: "Too many upload requests. Wait a moment and try again." }, { status: 429 });
  }
  const config = readGoogleConfig();
  if (!config) {
    const blocked = connectionCheck();
    return NextResponse.json(blocked.body, { status: blocked.status });
  }
  const body = (await request.json().catch(() => null)) as {
    submissionId?: string;
    name?: string;
    size?: number;
    mime?: string;
    idempotencyKey?: string;
    relativePath?: string;
  } | null;
  if (!body?.submissionId || !body.name || !body.idempotencyKey || !Number.isFinite(body.size)) {
    return NextResponse.json({ ok: false, message: "The upload could not be read." }, { status: 400 });
  }
  const classified = classifyDatasetFile(body.name, body.size ?? 0);
  if (classified.kind === "rejected") {
    return NextResponse.json({ ok: false, message: classified.reason }, { status: 400 });
  }
  const limits = readUploadLimits();
  if ((body.size ?? 0) > limits.maxFileBytes) {
    return NextResponse.json({ ok: false, message: "This file is larger than the upload limit." }, { status: 413 });
  }
  try {
    const token = await requestAccessToken(config, fetch);
    const folderId = await findSubmissionFolder(token, body.submissionId, fetch);
    if (!folderId) return NextResponse.json({ ok: false, message: "The submission folder is missing. Nothing was saved." }, { status: 404 });
    const stored = await submissionByteTotal(token, folderId, fetch);
    const session = await reserveUpload({
      submissionId: body.submissionId,
      idempotencyKey: body.idempotencyKey,
      name: body.name,
      relativePath: body.relativePath || body.name,
      category: classified.kind,
      size: body.size ?? 0,
      mimeType: body.mime || "application/octet-stream",
      maxSubmissionBytes: limits.maxSubmissionBytes,
      storedBytes: stored,
    });
    return NextResponse.json({ ok: true, ...publicUpload(session) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The upload was not started.";
    return NextResponse.json({ ok: false, message }, { status: 409 });
  }
}
