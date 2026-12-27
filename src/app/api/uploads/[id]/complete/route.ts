import { NextResponse } from "next/server";
import { authorizeMutableSubmission, authorizeSubmission, FINALIZED_MUTATION_MESSAGE } from "@/server/services/submissions";
import { SubmissionNotSaved } from "@/server/errors";
import { getUpload, publicUpload } from "@/server/uploads/sessions";
import { completeDirectUpload } from "@/server/storage/direct-upload";
import { originAllowed } from "@/server/security/origin";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The upload was rejected." }, { status: 403 });
  const { id } = await context.params;
  const session = await getUpload(id);
  if (!session) return NextResponse.json({ ok: false, message: "The upload session has expired or does not exist." }, { status: 404 });
  const uploadToken = request.headers.get("x-petlens-upload-token") ?? "";
  if (!(await authorizeSubmission(session.submissionId, uploadToken))) {
    return NextResponse.json({ ok: false, message: "The upload was rejected." }, { status: 403 });
  }
  try {
    await authorizeMutableSubmission(session.submissionId, uploadToken);
    const body = (await request.json().catch(() => null)) as { parts?: Array<{ partNumber: number; etag: string }> } | null;
    if (!(session.driveFileId && session.storageStatus === "uploaded")) {
      await completeDirectUpload(id, body?.parts ?? []);
    }
    const updated = await getUpload(id);
    return NextResponse.json({ ok: true, ...publicUpload(updated ?? session) });
  } catch (error) {
    const message = error instanceof SubmissionNotSaved ? error.message : error instanceof Error ? error.message : FINALIZED_MUTATION_MESSAGE;
    return NextResponse.json({ ok: false, message }, { status: 409 });
  }
}
