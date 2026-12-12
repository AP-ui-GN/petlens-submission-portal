import { NextResponse } from "next/server";
import { z } from "zod";
import { notesSchema } from "@/lib/notes";
import { mimeTypeFor, sortUploadBytes } from "@/lib/research-files";
import { connectionCheck, readGoogleConfig, type SubmitResponse } from "@/server/google/config";
import { SubmissionNotSaved, submitResearchData } from "@/server/google/submit";

export const dynamic = "force-dynamic";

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
  if (contentType.includes("application/json")) {
    const result = connectionCheck();
    return NextResponse.json(result.body, { status: result.status });
  }

  const config = readGoogleConfig();
  if (!config) {
    const blocked = connectionCheck();
    return NextResponse.json(blocked.body, { status: blocked.status });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(failure("The submission could not be read. Nothing was saved."), { status: 400 });
  }

  let recordJson: unknown;
  try {
    recordJson = JSON.parse(String(form.get("record") ?? "{}"));
  } catch {
    return NextResponse.json(failure("The submission could not be read. Nothing was saved."), { status: 400 });
  }
  const parsed = recordSchema.safeParse(recordJson);
  if (!parsed.success) {
    const notesOnly = parsed.error.issues.every((issue) => issue.path[0] === "notes");
    const message = notesOnly
      ? "Describe the dog's issue, what the files cover, and what the videos show. Nothing was saved."
      : "Researcher information is incomplete. Nothing was saved.";
    return NextResponse.json(failure(message), { status: 400 });
  }

  const uploaded = [...(await readUploads(form.getAll("videos"))), ...(await readUploads(form.getAll("documents")))];
  const sorted = await sortUploadBytes(uploaded.map(({ name, bytes }) => ({ name, bytes })));
  const videos = sorted.videos.filter((file) => !file.error).map(toUpload);
  const documents = sorted.documents.filter((file) => !file.error).map(toUpload);
  if (videos.length === 0) {
    return NextResponse.json(failure("Add at least one video. Nothing was saved."), { status: 400 });
  }

  try {
    const saved = await submitResearchData({
      config,
      record: parsed.data,
      videos,
      documents,
    });
    const body: SubmitResponse = {
      ok: true,
      saved: true,
      connected: true,
      submissionId: saved.submissionId,
    };
    return NextResponse.json(body);
  } catch (error) {
    const message = error instanceof SubmissionNotSaved ? error.message : "The submission was not saved.";
    return NextResponse.json(failure(message), { status: 502 });
  }
}

function failure(message: string): SubmitResponse {
  return { ok: false, saved: false, connected: true, message };
}

function toUpload(file: { name: string; bytes: Uint8Array }) {
  return { name: file.name, type: mimeTypeFor(file.name), bytes: file.bytes };
}

async function readUploads(entries: FormDataEntryValue[]) {
  const files = entries.filter((entry): entry is File => entry instanceof File);
  return Promise.all(
    files.map(async (file) => ({
      name: file.name,
      type: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    })),
  );
}
