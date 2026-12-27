import { NextResponse } from "next/server";
import { createOwnerDraft, createOwnerSubmission, finalizeOwnerSubmission, ownerSubmissionStatus } from "@/server/services/owner-submissions";
import { originAllowed } from "@/server/security/origin";
import { clientIp } from "@/server/security/client-ip";
import { enforceRateLimit } from "@/server/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const url = new URL(request.url);
  const submissionId = url.searchParams.get("submissionId") ?? "";
  const email = url.searchParams.get("email") ?? "";
  const status = await ownerSubmissionStatus({ submissionId, email });
  if (!status) return NextResponse.json({ ok: false, message: "No matching owner submission was found." }, { status: 404 });
  return NextResponse.json({ ok: true, submission: status });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The submission was rejected." }, { status: 403 });
  if (!(await enforceRateLimit(`owner-create:${clientIp(request)}`, 20, 60_000))) {
    return NextResponse.json({ ok: false, message: "Too many submissions. Wait a moment and try again." }, { status: 429 });
  }
  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const body = (await request.json()) as Record<string, string> & { intent?: string; submissionId?: string; uploadToken?: string };
      if (body.intent === "finalize") {
        const finished = await finalizeOwnerSubmission({ submissionId: body.submissionId ?? "", uploadToken: body.uploadToken ?? "" });
        return NextResponse.json({ ok: true, ...finished });
      }
      const created = await createOwnerDraft({
        fullName: body.fullName ?? "",
        email: body.email ?? "",
        dogName: body.dogName ?? "",
        breed: body.breed ?? "",
        age: body.age ?? "",
        weight: body.weight ?? "",
        category: body.category ?? "",
        movement: body.movement ?? "",
        surface: body.surface ?? "",
        cameraAngle: body.cameraAngle ?? "",
        recordedOn: body.recordedOn ?? "",
        slowMotion: body.slowMotion ?? "",
        observations: body.observations ?? "",
      });
      return NextResponse.json({ ok: true, ...created });
    }
    const form = await request.formData();
    const videos = form.getAll("videos").filter((item): item is File => item instanceof File && item.size > 0);
    const created = await createOwnerSubmission({
      fullName: String(form.get("fullName") ?? ""),
      email: String(form.get("email") ?? ""),
      dogName: String(form.get("dogName") ?? ""),
      breed: String(form.get("breed") ?? ""),
      age: String(form.get("age") ?? ""),
      weight: String(form.get("weight") ?? ""),
      category: String(form.get("category") ?? ""),
      movement: String(form.get("movement") ?? ""),
      surface: String(form.get("surface") ?? ""),
      cameraAngle: String(form.get("cameraAngle") ?? ""),
      recordedOn: String(form.get("recordedOn") ?? ""),
      slowMotion: String(form.get("slowMotion") ?? ""),
      observations: String(form.get("observations") ?? ""),
      videos,
    });
    return NextResponse.json({ ok: true, submissionId: created.submissionId });
  } catch (error) {
    return NextResponse.json({ ok: false, message: error instanceof Error ? error.message : "The submission was not saved." }, { status: 400 });
  }
}
