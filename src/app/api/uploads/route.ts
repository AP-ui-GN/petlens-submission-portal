import { NextResponse } from "next/server";
import { isSubmissionPublicId, isUuid } from "@/lib/ids";
import { classifyDatasetFile } from "@/lib/research-files";
import { readUploadLimits } from "@/lib/limits";
import { readGoogleConfig, connectionCheck } from "@/server/google/config";
import { clientIp } from "@/server/security/client-ip";
import { originAllowed } from "@/server/security/origin";
import { rateLimit } from "@/server/rate-limit";
import { authorizeSubmission } from "@/server/services/submissions";
import { listUploads, publicUpload, reserveUpload } from "@/server/uploads/sessions";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The upload was rejected." }, { status: 403 });
  const url = new URL(request.url);
  const submissionId = url.searchParams.get("submissionId") ?? "";
  const uploadToken = request.headers.get("x-petlens-upload-token") ?? "";
  if (!isSubmissionPublicId(submissionId) || !(await authorizeSubmission(submissionId, uploadToken))) {
    return NextResponse.json({ ok: false, message: "The submission id is missing." }, { status: 400 });
  }
  const uploads = await listUploads(submissionId);
  return NextResponse.json({ ok: true, uploads: uploads.map(publicUpload) });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The upload was rejected." }, { status: 403 });
  const ip = clientIp(request);
  if (!rateLimit(`upload-start:${ip}`, 120, 60_000)) {
    return NextResponse.json({ ok: false, message: "Too many upload requests. Wait a moment and try again." }, { status: 429 });
  }
  const config = readGoogleConfig();
  if (!config && !(process.env.PETLENS_SKIP_DRIVE === "1" && process.env.PETLENS_ENV !== "production")) {
    const blocked = connectionCheck();
    return NextResponse.json(blocked.body, { status: blocked.status });
  }
  const body = (await request.json().catch(() => null)) as {
    submissionId?: string;
    name?: string;
    size?: number;
    mime?: string;
    clientFileKey?: string;
    idempotencyKey?: string;
    relativePath?: string;
  } | null;
  const clientFileKey = body?.clientFileKey ?? body?.idempotencyKey ?? "";
  if (!body?.submissionId || !body.name || !isUuid(clientFileKey) || !Number.isFinite(body.size)) {
    return NextResponse.json({ ok: false, message: "The upload could not be read." }, { status: 400 });
  }
  const uploadToken = request.headers.get("x-petlens-upload-token") ?? "";
  if (!(await authorizeSubmission(body.submissionId, uploadToken))) {
    return NextResponse.json({ ok: false, message: "The submission id is missing." }, { status: 403 });
  }
  const classified = classifyDatasetFile(body.name, body.size ?? 0);
  if (classified.kind === "rejected") return NextResponse.json({ ok: false, message: classified.reason }, { status: 400 });
  const limits = readUploadLimits();
  if ((body.size ?? 0) > limits.maxFileBytes) {
    return NextResponse.json({ ok: false, message: "This file is larger than the upload limit." }, { status: 413 });
  }
  try {
    const session = await reserveUpload({
      submissionId: body.submissionId,
      clientFileKey,
      name: body.name,
      relativePath: body.relativePath || body.name,
      category: classified.kind,
      size: body.size ?? 0,
      mimeType: body.mime || "application/octet-stream",
      maxSubmissionBytes: limits.maxSubmissionBytes,
    });
    return NextResponse.json({ ok: true, ...publicUpload(session) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The upload was not started.";
    return NextResponse.json({ ok: false, message }, { status: 409 });
  }
}
