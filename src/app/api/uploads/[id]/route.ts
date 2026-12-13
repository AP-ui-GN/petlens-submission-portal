import { NextResponse } from "next/server";
import { magicByteProblem } from "@/lib/magic";
import { readGoogleConfig } from "@/server/google/config";
import { parseContentRange } from "@/server/google/ranges";
import { GoogleDriveStorage } from "@/server/storage/adapters/google-drive";
import { clientIp } from "@/server/security/client-ip";
import { originAllowed } from "@/server/security/origin";
import { rateLimit } from "@/server/rate-limit";
import { getPool } from "@/server/db/pool";
import { authorizeSubmission } from "@/server/services/submissions";
import { getUpload, markUploadFailed, publicUpload, recordChunk, saveDriveSession } from "@/server/uploads/sessions";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_CHUNK = 8 * 256 * 1024;

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The upload was rejected." }, { status: 403 });
  const ip = clientIp(request);
  if (!rateLimit(`upload-chunk:${ip}`, 600, 60_000)) {
    return NextResponse.json({ ok: false, message: "Too many upload requests. Wait a moment and try again." }, { status: 429 });
  }
  const { id } = await context.params;
  const session = await getUpload(id);
  if (!session) return NextResponse.json({ ok: false, message: "The upload session has expired or does not exist." }, { status: 404 });
  const uploadToken = request.headers.get("x-petlens-upload-token") ?? "";
  if (!(await authorizeSubmission(session.submissionId, uploadToken))) {
    return NextResponse.json({ ok: false, message: "The upload was rejected." }, { status: 403 });
  }
  if (session.storageStatus === "uploaded" && session.driveFileId) {
    return NextResponse.json({ ok: true, ...publicUpload(session) });
  }
  const range = parseContentRange(request.headers.get("content-range"), session.size);
  if (!range) return NextResponse.json({ ok: false, message: "The upload chunk was not readable.", uploadedBytes: session.uploadedBytes }, { status: 400 });
  if (range.end < session.uploadedBytes) return NextResponse.json({ ok: true, ...publicUpload(session) });
  if (range.start !== session.uploadedBytes) {
    return NextResponse.json(
      { ok: false, message: "Resume this file from the last confirmed byte.", uploadedBytes: session.uploadedBytes },
      { status: 409 },
    );
  }
  const length = range.end - range.start + 1;
  if (length > MAX_CHUNK) {
    return NextResponse.json({ ok: false, message: "The upload chunk is too large.", uploadedBytes: session.uploadedBytes }, { status: 413 });
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength !== length) {
    return NextResponse.json({ ok: false, message: "The upload chunk length did not match.", uploadedBytes: session.uploadedBytes }, { status: 400 });
  }
  if (range.start === 0) {
    const magic = magicByteProblem(session.originalName, bytes);
    if (magic) {
      await markUploadFailed(session.id, magic);
      return NextResponse.json({ ok: false, message: magic, uploadedBytes: 0 }, { status: 400 });
    }
  }
  const config = readGoogleConfig();
  if (!config) return NextResponse.json({ ok: false, message: "Google Drive and Sheets are not connected. Nothing was saved." }, { status: 503 });
  try {
    const provider = new GoogleDriveStorage(config, fetch);
    let sessionUrl = session.driveSessionUrl;
    if (!sessionUrl) {
      const container = await containerFor(session.internalSubmissionId, session.category);
      if (!container) throw new Error("The submission folder is missing.");
      const started = await provider.beginUpload({
        container: { provider: "gdrive", id: container },
        storedName: session.storedName ?? session.originalName,
        size: session.size,
        mimeType: session.mimeType,
        tags: { submissionId: session.submissionId, clientFileKey: session.clientFileKey },
      });
      sessionUrl = started.providerState;
      await saveDriveSession(session.id, sessionUrl);
    }
    const pushed = await provider.uploadChunk({ providerState: sessionUrl, offset: range.start, bytes, total: session.size });
    await recordChunk(session.id, pushed.nextOffset, pushed.object?.ref.id);
    const updated = await getUpload(session.id);
    return NextResponse.json({ ok: true, ...publicUpload(updated ?? session) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Drive did not accept the upload chunk.";
    await markUploadFailed(session.id, message);
    return NextResponse.json({ ok: false, message, uploadedBytes: session.uploadedBytes }, { status: 502 });
  }
}

async function containerFor(submissionId: number, category: string) {
  const kind = category === "document" ? "documents" : category === "archive" ? "dataset" : "videos";
  const result = await getPool().query<{ provider_container_id: string | null }>(
    "SELECT provider_container_id FROM storage_containers WHERE submission_id = $1 AND kind = $2",
    [submissionId, kind],
  );
  return result.rows[0]?.provider_container_id ?? null;
}
