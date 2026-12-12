import { NextResponse } from "next/server";
import { z } from "zod";
import { notesSchema } from "@/lib/notes";
import { readUploadLimits } from "@/lib/limits";
import { readGoogleConfig, connectionCheck, type SubmitResponse } from "@/server/google/config";
import { SubmissionNotSaved } from "@/server/google/submit";
import { finalizeSubmission, openSubmission, uploadOneFile } from "@/server/submissions";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const recordSchema = z.object({
  fullName: z.string().trim().min(1),
  email: z.string().trim().email(),
  organizationName: z.string().trim().min(1),
  fieldOfResearch: z.string().trim().min(1),
  researchDetails: z.string().trim().max(8000).optional().default(""),
  notes: notesSchema,
});

export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) return handleJson(request);
  if (contentType.includes("multipart/form-data")) return handleUpload(request);
  return NextResponse.json(failure("The submission could not be read. Nothing was saved."), { status: 400 });
}

async function handleJson(request: Request) {
  let body: Record<string, unknown>;
  try {
    const parsed = (await request.json()) as unknown;
    body = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return NextResponse.json(failure("The submission could not be read. Nothing was saved."), { status: 400 });
  }
  const intent = typeof body.intent === "string" ? body.intent : "check";
  if (intent === "check") {
    const result = connectionCheck();
    return NextResponse.json(result.body, { status: result.status });
  }
  const config = readGoogleConfig();
  if (!config) {
    const blocked = connectionCheck();
    return NextResponse.json(blocked.body, { status: blocked.status });
  }
  const record = recordSchema.safeParse(body.record);
  if (!record.success) {
    const notesOnly = record.error.issues.every((issue) => issue.path[0] === "notes");
    const message = notesOnly
      ? "Describe the dog's issue, what the files cover, and what the videos show. Nothing was saved."
      : "Researcher information is incomplete. Nothing was saved.";
    return NextResponse.json(failure(message), { status: 400 });
  }
  try {
    if (intent === "create") {
      const opened = await openSubmission({ config });
      const response: SubmitResponse = { ok: true, saved: false, connected: true, submissionId: opened.submissionId };
      return NextResponse.json(response);
    }
    if (intent === "finalize") {
      const submissionId = typeof body.submissionId === "string" ? body.submissionId : "";
      const failedCount = typeof body.failedCount === "number" && body.failedCount > 0 ? Math.floor(body.failedCount) : 0;
      if (!/^SUB-[A-F0-9]{12}$/.test(submissionId)) {
        return NextResponse.json(failure("The submission id is missing. Nothing was saved."), { status: 400 });
      }
      const saved = await finalizeSubmission({ config, record: record.data, submissionId, failedCount });
      const response: SubmitResponse = {
        ok: true,
        saved: true,
        connected: true,
        submissionId: saved.submissionId,
        partial: saved.partial,
        syncPending: saved.syncPending,
      };
      return NextResponse.json(response);
    }
  } catch (error) {
    const message = error instanceof SubmissionNotSaved ? error.message : "The submission was not saved.";
    return NextResponse.json(failure(message), { status: 502 });
  }
  return NextResponse.json(failure("The submission could not be read. Nothing was saved."), { status: 400 });
}

async function handleUpload(request: Request) {
  const config = readGoogleConfig();
  if (!config) {
    const blocked = connectionCheck();
    return NextResponse.json(blocked.body, { status: blocked.status });
  }
  try {
    const uploaded = await uploadOneFile({ config, request, limits: readUploadLimits() });
    const response: SubmitResponse = {
      ok: true,
      saved: false,
      connected: true,
      submissionId: uploaded.submissionId,
      files: uploaded.files,
    };
    return NextResponse.json(response);
  } catch (error) {
    const message = error instanceof SubmissionNotSaved ? error.message : "The file was not uploaded.";
    return NextResponse.json(failure(message), { status: 502 });
  }
}

function failure(message: string): SubmitResponse {
  return { ok: false, saved: false, connected: true, message };
}
