import { NextResponse } from "next/server";
import { isSubmissionPublicId, isUuid } from "@/lib/ids";
import { classifyDatasetFile } from "@/lib/research-files";
import { readUploadLimits } from "@/lib/limits";
import { readGoogleConfig, connectionCheck } from "@/server/google/config";
import { clientIp } from "@/server/security/client-ip";
import { originAllowed } from "@/server/security/origin";
import { configuredLimit, enforceRateLimit } from "@/server/rate-limit";
import { authorizeMutableSubmission, authorizeSubmission, FINALIZED_MUTATION_MESSAGE } from "@/server/services/submissions";
import { SubmissionNotSaved } from "@/server/google/errors";
import { GoogleDriveStorage } from "@/server/storage/adapters/google-drive";
import { getPool } from "@/server/db/pool";
import { getUpload, listUploads, publicUpload, reserveUpload } from "@/server/uploads/sessions";
import { pushStagedBytes } from "@/server/uploads/staging";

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
  const archives = await getPool().query<{ client_file_key: string; status: string; rejection_reason: string | null }>(
    `SELECT archives.client_file_key, archives.status, archives.rejection_reason
     FROM archives JOIN submissions ON submissions.id = archives.submission_id
     WHERE submissions.public_id = $1
     ORDER BY archives.id`,
    [submissionId],
  );
  return NextResponse.json({
    ok: true,
    uploads: uploads.map(publicUpload),
    archives: archives.rows.map((row) => ({ clientFileKey: row.client_file_key, status: row.status, message: row.rejection_reason })),
  });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The upload was rejected." }, { status: 403 });
  const ip = clientIp(request);
  if (!(await enforceRateLimit(`upload-start:${ip}`, configuredLimit("UPLOAD_STARTS_PER_MINUTE", 5000), 60_000))) {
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
  try {
    if (!(await authorizeMutableSubmission(body.submissionId, uploadToken))) {
      return NextResponse.json({ ok: false, message: "The submission id is missing." }, { status: 403 });
    }
  } catch (error) {
    const message = error instanceof SubmissionNotSaved ? error.message : FINALIZED_MUTATION_MESSAGE;
    return NextResponse.json({ ok: false, message }, { status: 409 });
  }
  const classified = classifyDatasetFile(body.name, body.size ?? 0);
  if (classified.kind === "rejected") return NextResponse.json({ ok: false, message: classified.reason }, { status: 400 });
  const limits = readUploadLimits();
  if ((body.size ?? 0) > limits.maxFileBytes) {
    return NextResponse.json({ ok: false, message: "This file is larger than the upload limit." }, { status: 413 });
  }
  try {
    let session = await reserveUpload({
      submissionId: body.submissionId,
      clientFileKey,
      name: body.name,
      relativePath: body.relativePath || body.name,
      category: classified.kind,
      size: body.size ?? 0,
      mimeType: body.mime || "application/octet-stream",
      maxSubmissionBytes: limits.maxSubmissionBytes,
    });
    if (config && session.uploadedBytes >= session.size && session.size > 0 && !session.driveFileId) {
      const container = await stagedContainer(session.internalSubmissionId, session.category);
      if (!container) {
        return NextResponse.json({ ok: false, staged: true, message: "The submission folder is missing.", ...publicUpload(session) }, { status: 502 });
      }
      try {
        await pushStagedBytes({ sessionId: session.id, provider: new GoogleDriveStorage(config, fetch), containerId: container });
        session = (await getUpload(session.id)) ?? session;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Drive did not finish the upload.";
        return NextResponse.json({ ok: false, staged: true, message, ...publicUpload(session) }, { status: 502 });
      }
    }
    return NextResponse.json({ ok: true, ...publicUpload(session) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The upload was not started.";
    return NextResponse.json({ ok: false, message }, { status: 409 });
  }
}

async function stagedContainer(submissionId: number, category: string) {
  const kind = category === "document" ? "documents" : category === "archive" ? "dataset" : "videos";
  const result = await getPool().query<{ provider_container_id: string | null }>(
    "SELECT provider_container_id FROM storage_containers WHERE submission_id = $1 AND kind = $2",
    [submissionId, kind],
  );
  return result.rows[0]?.provider_container_id ?? null;
}
