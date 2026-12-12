import { NextResponse } from "next/server";
import { readGoogleConfig } from "@/server/google/config";
import { findSubmissionFolder, requestAccessToken } from "@/server/google/submit";
import { parseContentRange, uploadDriveRange } from "@/server/google/ranges";
import { getDatabase } from "@/server/db";
import { originAllowed, rateLimit } from "@/server/rate-limit";
import { getUpload, markUploadFailed, publicUpload, recordChunk, saveDriveSession } from "@/server/uploads/sessions";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_CHUNK = 8 * 256 * 1024;

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The upload was rejected." }, { status: 403 });
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!rateLimit(`upload-chunk:${ip}`, 600, 60_000)) {
    return NextResponse.json({ ok: false, message: "Too many upload requests. Wait a moment and try again." }, { status: 429 });
  }
  const { id } = await context.params;
  const db = getDatabase();
  const session = getUpload(db, id);
  if (!session) return NextResponse.json({ ok: false, message: "The upload session has expired or does not exist." }, { status: 404 });
  if (session.storageStatus === "uploaded" && session.driveFileId) {
    return NextResponse.json({ ok: true, ...publicUpload(session) });
  }
  const range = parseContentRange(request.headers.get("content-range"), session.size);
  if (!range) return NextResponse.json({ ok: false, message: "The upload chunk was not readable.", uploadedBytes: session.uploadedBytes }, { status: 400 });
  if (range.end < session.uploadedBytes) {
    return NextResponse.json({ ok: true, ...publicUpload(session) });
  }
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
  const config = readGoogleConfig();
  if (!config) return NextResponse.json({ ok: false, message: "Google Drive and Sheets are not connected. Nothing was saved." }, { status: 503 });
  try {
    const token = await requestAccessToken(config, fetch);
    let sessionUrl = session.driveSessionUrl;
    if (!sessionUrl) {
      const folderId = await findSubmissionFolder(token, session.submissionId, fetch);
      if (!folderId) throw new Error("The submission folder is missing.");
      sessionUrl = await startSession(token, folderId, session.originalName, session.mimeType, session.size);
      saveDriveSession(db, session.id, sessionUrl);
    }
    const pushed = await uploadDriveRange(sessionUrl, range.start, range.end, session.size, bytes, fetch);
    recordChunk(db, session.id, pushed.uploadedBytes, pushed.fileId);
    const updated = getUpload(db, session.id);
    return NextResponse.json({ ok: true, ...publicUpload(updated ?? session) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Drive did not accept the upload chunk.";
    markUploadFailed(db, session.id, message);
    return NextResponse.json({ ok: false, message, uploadedBytes: session.uploadedBytes }, { status: 502 });
  }
}

async function startSession(token: string, parentId: string, name: string, mime: string, size: number) {
  const started = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "x-upload-content-type": mime,
      "x-upload-content-length": String(size),
    },
    body: JSON.stringify({ name, parents: [parentId] }),
  });
  const location = started.headers.get("location");
  if (!started.ok || !location) throw new Error("Drive did not start the upload.");
  return location;
}
