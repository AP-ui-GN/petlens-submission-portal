import { NextResponse } from "next/server";
import { z } from "zod";
import { isSubmissionPublicId, isUuid } from "@/lib/ids";
import { notesSchema } from "@/lib/notes";
import { readUploadLimits } from "@/lib/limits";
import { readGoogleConfig, connectionCheck, type SubmitResponse } from "@/server/google/config";
import { SubmissionNotSaved } from "@/server/google/errors";
import { clientIp } from "@/server/security/client-ip";
import { originAllowed } from "@/server/security/origin";
import { enforceRateLimit } from "@/server/rate-limit";
import { captchaAllows } from "@/server/security/captcha";
import { productionIntakeBlock } from "@/server/services/consent";
import { createResearchSubmission, finalizePortalSubmission, prepareDriveTree } from "@/server/services/submissions";
import { replaceSubmissionContributors, updateDocumentMetadata, updateVideoMetadata, type DogPlan, type FieldStatus } from "@/server/services/identity";
import { authorizeMutableSubmission, authorizeSubmission, FINALIZED_MUTATION_MESSAGE } from "@/server/services/submissions";
import { uploadOneFile } from "@/server/submissions";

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

const statusSchema = z.enum(["provided", "unknown", "not_provided", "not_applicable"]);

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json(failure("The submission was rejected."), { status: 403 });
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
  if (intent === "create" && (body.consentAccepted !== true || typeof body.consentBodySha256 !== "string" || !/^[a-f0-9]{64}$/i.test(body.consentBodySha256))) {
    return NextResponse.json(failure("Consent is required. Nothing was saved."), { status: 400 });
  }
  if (intent === "create") {
    const intakeBlock = await productionIntakeBlock();
    if (intakeBlock) return NextResponse.json(failure(intakeBlock), { status: 400 });
  }
  const config = readGoogleConfig();
  if (!config && !driveSkipped()) {
    const blocked = connectionCheck();
    return NextResponse.json(blocked.body, { status: blocked.status });
  }
  const record = recordSchema.safeParse(body.record);
  if (!record.success && intent !== "metadata") {
    const notesOnly = record.error.issues.every((issue) => issue.path[0] === "notes");
    const message = notesOnly
      ? "Describe the dog's issue, what the files cover, and what the videos show. Nothing was saved."
      : "Researcher information is incomplete. Nothing was saved.";
    return NextResponse.json(failure(message), { status: 400 });
  }
  try {
    if (intent === "create") {
      if (!record.success) return NextResponse.json(failure("Researcher information is incomplete. Nothing was saved."), { status: 400 });
      if (!(await enforceRateLimit(`create:${clientIp(request)}`, 30, 60_000))) {
        return NextResponse.json(failure("Too many submission requests. Wait a moment and try again."), { status: 429 });
      }
      const captcha = await captchaAllows(typeof body.captchaToken === "string" ? body.captchaToken : undefined);
      if (!captcha.ok) return NextResponse.json(failure("The abuse check did not pass. Nothing was saved."), { status: 400 });
      const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";
      const consentVersionId = typeof body.consentVersionId === "number" ? body.consentVersionId : Number(body.consentVersionId);
      const consentBodySha256 = typeof body.consentBodySha256 === "string" ? body.consentBodySha256 : "";
      if (!isUuid(idempotencyKey) || !Number.isInteger(consentVersionId) || body.consentAccepted !== true || !/^[a-f0-9]{64}$/i.test(consentBodySha256)) {
        return NextResponse.json(failure("Consent is required. Nothing was saved."), { status: 400 });
      }
      const created = await createResearchSubmission({
        ...record.data,
        idempotencyKey,
        consentVersionId,
        consentAccepted: true,
        consentBodySha256,
      });
      if (config) await prepareDriveTree(config, created.submissionId);
      const response: SubmitResponse = {
        ok: true,
        saved: false,
        connected: true,
        submissionId: created.submissionId,
        uploadToken: created.uploadToken,
        alreadyExisted: created.alreadyExisted,
      };
      return NextResponse.json(response);
    }
    if (intent === "finalize" || intent === "metadata") {
      if (!record.success && intent === "finalize") {
        return NextResponse.json(failure("Researcher information is incomplete. Nothing was saved."), { status: 400 });
      }
      const submissionId = typeof body.submissionId === "string" ? body.submissionId : "";
      const uploadToken = request.headers.get("x-petlens-upload-token") ?? "";
      if (!isSubmissionPublicId(submissionId)) {
        return NextResponse.json(failure("The submission id is missing. Nothing was saved."), { status: 400 });
      }
      const access = intent === "finalize"
        ? await authorizeSubmission(submissionId, uploadToken)
        : await authorizeMutableSubmission(submissionId, uploadToken).catch((error: unknown) => {
            if (error instanceof SubmissionNotSaved && error.message === FINALIZED_MUTATION_MESSAGE) return "finalized" as const;
            throw error;
          });
      if (access === "finalized") return NextResponse.json(failure(FINALIZED_MUTATION_MESSAGE), { status: 409 });
      if (!access) return NextResponse.json(failure("The submission id is missing. Nothing was saved."), { status: 403 });
      const dogs = Array.isArray(body.dogs) ? (body.dogs as DogPlan[]) : undefined;
      const videos = Array.isArray(body.videos) ? body.videos : [];
      const documents = Array.isArray(body.documents) ? body.documents : [];
      for (const video of videos) {
        if (!video || typeof video !== "object") continue;
        const item = video as Record<string, unknown>;
        if (typeof item.clientFileKey !== "string") continue;
        await updateVideoMetadata(access.id, item.clientFileKey, {
          recordedOn: typeof item.recordedOn === "string" ? item.recordedOn : null,
          recordedOnStatus: statusSchema.safeParse(item.recordedOnStatus).data as FieldStatus | undefined,
          surfaceCode: typeof item.surfaceCode === "string" ? item.surfaceCode : null,
          surfaceStatus: statusSchema.safeParse(item.surfaceStatus).data as FieldStatus | undefined,
          gaitTypeCode: typeof item.gaitTypeCode === "string" ? item.gaitTypeCode : null,
          gaitTypeStatus: statusSchema.safeParse(item.gaitTypeStatus).data as FieldStatus | undefined,
          cameraAngleCode: typeof item.cameraAngleCode === "string" ? item.cameraAngleCode : null,
          cameraAngleStatus: statusSchema.safeParse(item.cameraAngleStatus).data as FieldStatus | undefined,
          isSlowMotion: typeof item.isSlowMotion === "boolean" ? item.isSlowMotion : null,
          isSlowMotionStatus: statusSchema.safeParse(item.isSlowMotionStatus).data as FieldStatus | undefined,
          movementDirectionCode: typeof item.movementDirectionCode === "string" ? item.movementDirectionCode : null,
          movementDirectionStatus: statusSchema.safeParse(item.movementDirectionStatus).data as FieldStatus | undefined,
          visibleLimbs: typeof item.visibleLimbs === "string" ? item.visibleLimbs : null,
          visibleLimbsStatus: statusSchema.safeParse(item.visibleLimbsStatus).data as FieldStatus | undefined,
          wholeDogVisible: typeof item.wholeDogVisible === "boolean" ? item.wholeDogVisible : null,
          wholeDogVisibleStatus: statusSchema.safeParse(item.wholeDogVisibleStatus).data as FieldStatus | undefined,
          cameraPositionCode: typeof item.cameraPositionCode === "string" ? item.cameraPositionCode : null,
          cameraPositionStatus: statusSchema.safeParse(item.cameraPositionStatus).data as FieldStatus | undefined,
          videoQualityCode: typeof item.videoQualityCode === "string" ? item.videoQualityCode : null,
          videoQualityStatus: statusSchema.safeParse(item.videoQualityStatus).data as FieldStatus | undefined,
          lightingCode: typeof item.lightingCode === "string" ? item.lightingCode : null,
          lightingStatus: statusSchema.safeParse(item.lightingStatus).data as FieldStatus | undefined,
          recordingDevice: typeof item.recordingDevice === "string" ? item.recordingDevice : null,
          recordingDeviceStatus: statusSchema.safeParse(item.recordingDeviceStatus).data as FieldStatus | undefined,
        });
      }
      for (const document of documents) {
        if (!document || typeof document !== "object") continue;
        const item = document as Record<string, unknown>;
        if (typeof item.clientFileKey !== "string") continue;
        await updateDocumentMetadata(access.id, item.clientFileKey, {
          categoryCode: typeof item.categoryCode === "string" && item.categoryCode.trim() ? item.categoryCode : null,
          description: typeof item.description === "string" ? item.description : null,
        });
      }
      const contributors = Array.isArray(body.contributors) ? body.contributors : [];
      await replaceSubmissionContributors(
        access.id,
        contributors.flatMap((entry) => {
          if (!entry || typeof entry !== "object") return [];
          const item = entry as Record<string, unknown>;
          if (typeof item.fullName !== "string" || typeof item.role !== "string") return [];
          return [{ fullName: item.fullName, email: typeof item.email === "string" ? item.email : null, role: item.role }];
        }),
      );
      if (intent === "metadata") return NextResponse.json({ ok: true, saved: false, connected: true, submissionId });
      const failedCount = typeof body.failedCount === "number" && body.failedCount > 0 ? Math.floor(body.failedCount) : 0;
      const saved = await finalizePortalSubmission({
        config,
        submissionId,
        uploadToken,
        failedCount,
        record: record.success ? record.data : emptyRecord(),
        dogs,
      });
      const response: SubmitResponse = {
        ok: true,
        saved: true,
        connected: true,
        submissionId: saved.submissionId,
        partial: saved.partial,
        syncPending: saved.syncPending,
        storedInDrive: saved.storedInDrive,
        videoCount: saved.videoCount,
        documentCount: saved.documentCount,
        archiveCount: saved.archiveCount,
        failedCount: saved.failedCount,
        organizationName: saved.organizationName,
      };
      return NextResponse.json(response);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : "";
    const message = error instanceof SubmissionNotSaved || detail.includes("Nothing was changed") ? detail : "The submission was not saved.";
    const status = message === FINALIZED_MUTATION_MESSAGE ? 409 : message.startsWith("Consent") || message.startsWith("Usage permissions") || message.includes("Nothing was changed") ? 400 : 502;
    return NextResponse.json(failure(message), { status });
  }
  return NextResponse.json(failure("The submission could not be read. Nothing was saved."), { status: 400 });
}

async function handleUpload(request: Request) {
  const config = readGoogleConfig();
  if (!config && !driveSkipped()) {
    const blocked = connectionCheck();
    return NextResponse.json(blocked.body, { status: blocked.status });
  }
  try {
    const uploaded = await uploadOneFile({ config, request, limits: readUploadLimits() });
    const response: SubmitResponse = uploaded.ok
      ? { ok: true, saved: false, connected: true, submissionId: uploaded.submissionId, files: uploaded.files }
      : {
          ok: false,
          saved: false,
          connected: true,
          submissionId: uploaded.submissionId,
          files: uploaded.files,
          message: "One or more files were not stored.",
        };
    return NextResponse.json(response);
  } catch (error) {
    const message = error instanceof SubmissionNotSaved ? error.message : "The file was not uploaded.";
    return NextResponse.json(failure(message), { status: 502 });
  }
}

function driveSkipped() {
  return process.env.PETLENS_SKIP_DRIVE === "1" && process.env.PETLENS_ENV !== "production";
}

function emptyRecord() {
  return { fullName: "", email: "placeholder@example.com", organizationName: "", fieldOfResearch: "", researchDetails: "", notes: "placeholder" };
}

function failure(message: string): SubmitResponse {
  return { ok: false, saved: false, connected: true, message };
}
