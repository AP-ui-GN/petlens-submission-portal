"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AlertCircle, FileText, FileVideo, Upload } from "lucide-react";
import { ConsentStep } from "@/components/consent-step";
import { DogPanel, type DogDraft } from "@/components/dog-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { assignFileKey, fileFingerprint, readFileKeyMap } from "@/lib/file-keys";
import { isSubmissionPublicId } from "@/lib/ids";
import { formatFileSize } from "@/lib/files";
import { notesSchema } from "@/lib/notes";
import { hasZipMagic, archiveEntryProblem } from "@/lib/archive-path";
import { classifyDatasetFile } from "@/lib/research-files";
import { researcherSchema, type Researcher } from "@/lib/researcher";
import type { FileOutcome } from "@/lib/upload-session";
import { DRIVE_CHUNK_MULTIPLE, nextChunkRange, uploadPercent } from "@/lib/upload-progress";
import { applyUploadResult, markForRetry, runUploadQueue, type QueueItem } from "@/lib/upload-session";
import { listZipEntries } from "@/lib/zip-directory";
import { isSavedSubmission, type SubmitResponse } from "@/server/submit-response";
import { clearSubmissionDraft, readSubmissionDraft, saveSubmissionDraft, submissionDraftKey } from "@/lib/submission-draft";
import { cn } from "@/lib/utils";

type LocalFile = QueueItem & {
  sourceName: string;
  file: File;
  size: number;
  uploadedBytes: number;
  kind: "video" | "document";
  clientFileKey: string;
  archiveKey?: string;
};

type RejectedFile = {
  key: string;
  name: string;
  reason: string;
};

const emptyResearcher: Researcher = {
  fullName: "",
  email: "",
  organizationName: "",
  fieldOfResearch: "",
  researchDetails: "",
};

export function SubmissionForm({ uploadConcurrency = 1 }: { uploadConcurrency?: number }) {
  const [step, setStep] = useState<1 | 2>(1);
  const [researcher, setResearcher] = useState<Researcher>(emptyResearcher);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [videos, setVideos] = useState<LocalFile[]>([]);
  const [documents, setDocuments] = useState<LocalFile[]>([]);
  const [rejected, setRejected] = useState<RejectedFile[]>([]);
  const [opening, setOpening] = useState(false);
  const openingRef = useRef(false);
  const fileKey = useRef(0);
  const [notes, setNotes] = useState("");
  const [notesError, setNotesError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const storedReceipt = useSyncExternalStore(subscribeReceipt, readReceiptSnapshot, () => null);
  const [confirmedId, setConfirmedId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Extract<SubmitResponse, { saved: true }> | null>(null);
  const shownReceipt = receipt ?? storedReceipt;
  const shownId = confirmedId ?? shownReceipt?.submissionId ?? null;
  const [consent, setConsent] = useState(false);
  const [consentBody, setConsentBody] = useState<string | null>(null);
  const [consentVersionId, setConsentVersionId] = useState<number | null>(null);
  const [consentBodySha256, setConsentBodySha256] = useState<string | null>(null);
  const [consentBlocked, setConsentBlocked] = useState<string | null>(null);
  const [permissionsConfigured, setPermissionsConfigured] = useState(false);
  const [dogs, setDogs] = useState<DogDraft[]>([]);
  const [fileDogs, setFileDogs] = useState<Record<string, string>>({});
  const [videoMeta, setVideoMeta] = useState<Record<string, VideoMeta>>({});
  const [documentMeta, setDocumentMeta] = useState<Record<string, DocumentMeta>>({});
  const [catalog, setCatalog] = useState<Catalog>({ surfaces: [], cameraAngles: [], gaitTypes: [], documentCategories: [], movementDirections: [], cameraPositions: [], videoQualities: [], lightingConditions: [] });
  const [contributors, setContributors] = useState<Array<{ fullName: string; email: string; role: string }>>([]);
  const [pending, setPending] = useState(false);
  const [awaitingPartial, setAwaitingPartial] = useState(false);
  const draftRestored = useRef(false);
  const submissionRef = useRef<string | null>(null);
  const tokenRef = useRef<string | null>(null);
  const idempotencyRef = useRef<string | null>(null);
  const filesRef = useRef<LocalFile[]>([]);

  useEffect(() => {
    queueMicrotask(() => {
      const draft = readSubmissionDraft(sessionStorage.getItem(submissionDraftKey()));
      if (draft && !sessionStorage.getItem("petlens-receipt")) {
        setStep(draft.step);
        setResearcher({
          fullName: draft.researcher.fullName ?? "",
          email: draft.researcher.email ?? "",
          organizationName: draft.researcher.organizationName ?? "",
          fieldOfResearch: draft.researcher.fieldOfResearch ?? "",
          researchDetails: draft.researcher.researchDetails ?? "",
        });
        setNotes(draft.notes ?? "");
        setDogs(Array.isArray(draft.dogs) ? draft.dogs as DogDraft[] : []);
        setContributors(Array.isArray(draft.contributors) ? draft.contributors : []);
        setFileDogs(draft.fileDogs ?? {});
        setVideoMeta((draft.videoMeta ?? {}) as Record<string, VideoMeta>);
        setDocumentMeta((draft.documentMeta ?? {}) as Record<string, DocumentMeta>);
      }
      draftRestored.current = true;
    });
    const saved = sessionStorage.getItem("petlens-submission-id");
    if (saved && isSubmissionPublicId(saved)) submissionRef.current = saved;
    tokenRef.current = sessionStorage.getItem("petlens-upload-token");
    idempotencyRef.current = sessionStorage.getItem("petlens-idempotency-key");
    if (submissionRef.current && tokenRef.current) {
      void fetch(`/api/uploads?submissionId=${encodeURIComponent(submissionRef.current)}`, {
        headers: { "x-petlens-upload-token": tokenRef.current },
      })
        .then((response) => response.json())
        .then((body: { uploads?: Array<{ clientFileKey?: string; name?: string; size?: number; uploadedBytes?: number; category?: string; complete?: boolean; fileId?: string | null; status?: string; error?: string | null; sourceArchiveKey?: string | null }> }) => {
          const restored = (body.uploads ?? []).flatMap((upload) => {
            if (!upload.clientFileKey || !upload.name || upload.category === "archive") return [];
            const kind: "video" | "document" = upload.category === "document" ? "document" : "video";
            const file = new File([], upload.name);
            const complete = Boolean(upload.complete && upload.fileId);
            return [{
              key: upload.clientFileKey,
              name: upload.name,
              sourceKey: upload.sourceArchiveKey ?? upload.clientFileKey,
              sourceName: upload.name,
              file,
              size: upload.size ?? 0,
              uploadedBytes: complete ? (upload.size ?? 0) : (upload.uploadedBytes ?? 0),
              kind,
              clientFileKey: upload.clientFileKey,
              archiveKey: upload.sourceArchiveKey ?? undefined,
              status: complete ? "uploaded" as const : "failed" as const,
              error: complete ? null : (upload.error || "Select this file again to finish the upload."),
              driveFileId: upload.fileId ?? undefined,
            }];
          });
          if (restored.length > 0 && filesRef.current.length === 0) {
            publish(restored);
            if (restored.some((item) => item.status === "failed") && restored.some((item) => item.status === "uploaded")) {
              setAwaitingPartial(true);
            }
          }
        })
        .catch(() => undefined);
    }
    void fetch("/api/research-catalog")
      .then((response) => response.json())
      .then((body: Catalog) => setCatalog(body))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!draftRestored.current || shownReceipt) return;
    saveSubmissionDraft({
      step,
      researcher,
      notes,
      dogs,
      contributors,
      fileDogs,
      videoMeta,
      documentMeta,
    });
  }, [step, researcher, notes, dogs, contributors, fileDogs, videoMeta, documentMeta, shownReceipt]);

  function nextKey(name: string) {
    fileKey.current += 1;
    return `${name}-${fileKey.current}`;
  }

  function publish(next: LocalFile[]) {
    filesRef.current = next;
    setVideos(next.filter((item) => item.kind === "video"));
    setDocuments(next.filter((item) => item.kind === "document"));
  }

  function fileClientKey(file: File, entryName: string, taken: Set<string>) {
    const assigned = assignFileKey(readFileKeyMap(sessionStorage.getItem("petlens-file-keys")), fileFingerprint(file, entryName), taken, () =>
      crypto.randomUUID(),
    );
    sessionStorage.setItem("petlens-file-keys", JSON.stringify(assigned.map));
    return assigned.key;
  }

  async function addResearchFiles(list: File[]) {
    if (list.length === 0 || openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    setNotice(null);
    try {
      const videoFiles: LocalFile[] = [];
      const documentFiles: LocalFile[] = [];
      const rejectedFiles: RejectedFile[] = [];
      const taken = new Set(filesRef.current.map((item) => item.clientFileKey));
      for (const file of list) {
        const described = await describeIncomingFile(file, nextKey, (entryName) => fileClientKey(file, entryName, taken));
        videoFiles.push(...described.videos);
        documentFiles.push(...described.documents);
        rejectedFiles.push(...described.rejected);
      }
      publish([...filesRef.current, ...videoFiles, ...documentFiles]);
      setRejected((current) => [...current, ...rejectedFiles]);
    } finally {
      openingRef.current = false;
      setOpening(false);
    }
  }

  async function continueToUpload() {
    const parsed = researcherSchema.safeParse(researcher);
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "");
        if (key && !errors[key]) errors[key] = issue.message;
      }
      setFieldErrors(errors);
      return;
    }
    const consentResponse = await fetch("/api/consent");
    const consentJson = (await consentResponse.json()) as {
      ok?: boolean;
      versionId?: number;
      body?: string;
      bodySha256?: string;
      productionBlocked?: boolean;
      permissionsConfigured?: boolean;
    };
    if (!consentResponse.ok || !consentJson.versionId || !consentJson.body || !consentJson.bodySha256) {
      setNotice("Consent text is not available. Nothing was saved.");
      return;
    }
    setFieldErrors({});
    setResearcher(parsed.data);
    setConsentVersionId(consentJson.versionId);
    setConsentBody(consentJson.body);
    setConsentBodySha256(consentJson.bodySha256);
    setConsentBlocked(consentJson.productionBlocked ? "This consent text is a placeholder and is blocked in production." : null);
    setPermissionsConfigured(consentJson.permissionsConfigured === true);
    setNotice(null);
    setStep(2);
  }

  async function submit() {
    await sendPending();
  }

  async function retryFile(key: string) {
    const sourceKey = filesRef.current.find((item) => item.key === key)?.sourceKey;
    if (!sourceKey) return;
    await sendPending(sourceKey, key);
  }

  async function recordSavedFiles() {
    setNotice(null);
    setPending(true);
    try {
      const failed = filesRef.current.filter((item) => item.status === "failed").length;
      const saved = await finalize(failed);
      if (!saved) return;
      setAwaitingPartial(false);
      setReceipt(saved);
      setConfirmedId(saved.submissionId);
      sessionStorage.setItem("petlens-receipt", JSON.stringify(saved));
      clearSubmissionDraft();
    } catch (error) {
      setNotice(error instanceof Error && error.message ? error.message : "The submission was not saved.");
    } finally {
      setPending(false);
    }
  }

  async function sendPending(onlySource?: string, retryKey?: string) {
    setNotice(null);
    const parsedNotes = notesSchema.safeParse(notes);
    const nextNotesError = parsedNotes.success ? null : (parsedNotes.error.issues[0]?.message ?? "Add the required notes.");
    setNotesError(nextNotesError);
    if (!parsedNotes.success) return;
    if (!consent) {
      setNotice("Confirm the data-handling statement before submitting. Nothing was saved.");
      return;
    }
    if (!filesRef.current.some((item) => item.kind === "video")) {
      setNotice("Add video files before submitting. Nothing was saved.");
      return;
    }
    const dogProblem = dogs.find((dog) => dogNumberProblem(dog));
    if (dogProblem) {
      setNotice(dogNumberProblem(dogProblem));
      return;
    }
    setPending(true);
    try {
      const connected = await googleIsConnected();
      if (!connected.ok) {
        const sources = onlySource
          ? [onlySource]
          : [...new Set(filesRef.current.filter((item) => item.status !== "uploaded").map((item) => item.sourceKey))];
        let next = filesRef.current;
        for (const sourceKey of sources) next = applyUploadResult(next, sourceKey, null, connected.message);
        publish(next);
        setNotice(connected.message);
        return;
      }
      const items = retryKey ? markForRetry(filesRef.current, retryKey) : filesRef.current;
      if (retryKey) publish(items);
      const uploadedItems = await uploadSources(items, onlySource);
      const failed = uploadedItems.filter((item) => item.status === "failed");
      const stored = uploadedItems.filter((item) => item.status === "uploaded");
      if (stored.length === 0) {
        setNotice(failed[0]?.error ?? "Nothing was saved.");
        return;
      }
      if (failed.length > 0) {
        setAwaitingPartial(stored.length > 0);
        setNotice("Some files were not saved. Retry those files. The submission stays open until every selected file is saved, or until you record only the files that were saved.");
        return;
      }
      const saved = await finalize(0);
      if (!saved) return;
      setAwaitingPartial(false);
      setReceipt(saved);
      setConfirmedId(saved.submissionId);
      sessionStorage.setItem("petlens-receipt", JSON.stringify(saved));
      clearSubmissionDraft();
    } catch (error) {
      setNotice(error instanceof Error && error.message ? error.message : "The submission was not saved.");
    } finally {
      setPending(false);
    }
  }

  async function googleIsConnected(): Promise<{ ok: true } | { ok: false; message: string }> {
    const check = await fetch("/api/submissions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ intent: "check" }),
    });
    const status = (await check.json()) as SubmitResponse;
    if (!status.ok || !status.connected || status.saved) {
      return { ok: false, message: "message" in status ? status.message : "The submission was not saved." };
    }
    return { ok: true };
  }

  async function ensureSubmission() {
    if (!idempotencyRef.current) {
      idempotencyRef.current = crypto.randomUUID();
      sessionStorage.setItem("petlens-idempotency-key", idempotencyRef.current);
    }
    if (submissionRef.current) return submissionRef.current;
    if (!consentVersionId || !consentBodySha256 || !consent) throw new Error("Consent is required. Nothing was saved.");
    const response = await fetch("/api/submissions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        intent: "create",
        record: { ...researcher, notes },
        idempotencyKey: idempotencyRef.current,
        consentVersionId,
        consentAccepted: true,
        consentBodySha256,
      }),
    });
    const body = (await response.json()) as SubmitResponse & { uploadToken?: string | null; alreadyExisted?: boolean };
    if (!body.ok || body.saved || !("submissionId" in body) || !body.submissionId) {
      throw new Error("message" in body ? body.message : "The submission was not saved.");
    }
    if (body.uploadToken) {
      tokenRef.current = body.uploadToken;
      sessionStorage.setItem("petlens-upload-token", body.uploadToken);
    }
    if (!tokenRef.current) throw new Error("The upload token is missing. Nothing was saved.");
    submissionRef.current = body.submissionId;
    sessionStorage.setItem("petlens-submission-id", body.submissionId);
    return body.submissionId;
  }

  async function uploadSources(items: LocalFile[], onlySource?: string) {
      const submissionId = await ensureSubmission();
      const token = tokenRef.current ?? "";
        return runUploadQueue(
        items,
        Math.min(Math.max(uploadConcurrency, 1), 4),
        async (sourceKey) => {
          const source = filesRef.current.find((item) => item.sourceKey === sourceKey);
          if (!source) throw new Error("The file is no longer in the queue.");
          const grouped = filesRef.current.filter((item) => item.sourceKey === sourceKey);
          if (source.file.name.toLowerCase().endsWith(".zip") || source.sourceName.toLowerCase().endsWith(".zip")) {
            return uploadZip(submissionId, token, source, grouped, publish, () => filesRef.current);
          }
          return uploadChunked(submissionId, token, source, publish, () => filesRef.current);
        },
      publish,
      onlySource ? [onlySource] : undefined,
    );
  }

  async function finalize(failedCount: number) {
    const submissionId = submissionRef.current;
    if (!submissionId) return null;
    const dogPlans = dogs.map((dog) => ({
      clientRef: dog.clientRef,
      label: dog.label,
      breedReported: dog.breedStatus === "provided" ? dog.breed || null : null,
      breedReportedStatus: dog.breedStatus,
      ageMonths: providedNumber(dog.ageStatus, dog.ageMonths),
      ageMonthsStatus: dog.ageStatus,
      weightKg: providedNumber(dog.weightStatus, dog.weightKg),
      weightKgStatus: dog.weightStatus,
      claimedDogPublicId: dog.claimedDogPublicId || null,
      notes: dog.notes.trim() || null,
      files: Object.entries(fileDogs)
        .filter(([, dogRef]) => dogRef === dog.clientRef)
        .map(([clientFileKey]) => clientFileKey),
    }));
    const videoPlans = videos.map((video) => ({ clientFileKey: video.clientFileKey, ...(videoMeta[video.clientFileKey] ?? emptyVideoMeta()) }));
    const documentPlans = documents.map((document) => ({
      clientFileKey: document.clientFileKey,
      categoryCode: documentMeta[document.clientFileKey]?.categoryCode || null,
      description: documentMeta[document.clientFileKey]?.description || null,
    }));
    const response = await fetch("/api/submissions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-petlens-upload-token": tokenRef.current ?? "" },
      body: JSON.stringify({
        intent: "finalize",
        submissionId,
        failedCount,
        record: { ...researcher, notes },
        dogs: dogPlans,
        videos: videoPlans,
        documents: documentPlans,
        contributors: contributors.filter((contributor) => contributor.fullName.trim()),
      }),
    });
    const result = (await response.json()) as SubmitResponse;
    if (!isSavedSubmission(result)) {
      setNotice("message" in result ? result.message : "The submission was not saved.");
      return null;
    }
    return result;
  }

  if (shownId && shownReceipt) {
    return (
      <FormFrame step={2}>
        <h1 className="text-2xl font-semibold text-navy">Submission received</h1>
        <p className="mt-3 text-sm leading-6 text-muted">
          PetLens has received this submission. It has not been reviewed, approved, or added to the research dataset.
        </p>
        <dl className="mt-6 grid gap-4 text-sm sm:grid-cols-2">
          <SummaryItem label="Submission ID" value={shownReceipt.submissionId} />
          <SummaryItem label="Organization" value={shownReceipt.organizationName || "Not recorded"} />
          <SummaryItem label="Videos received" value={String(shownReceipt.videoCount)} />
          <SummaryItem label="Documents received" value={String(shownReceipt.documentCount)} />
          <SummaryItem label="Archives received" value={String(shownReceipt.archiveCount)} />
          <SummaryItem label="Files still needing attention" value={String(shownReceipt.failedCount)} />
          <SummaryItem label="Storage" value={shownReceipt.storedInDrive ? "Stored by PetLens" : "Stored by PetLens"} />
          <SummaryItem
            label="Spreadsheet"
            value={shownReceipt.syncPending ? "Update still pending. Completed files do not need to be uploaded again." : "Row written"}
          />
          <SummaryItem label="Status" value="Received, awaiting review" />
        </dl>
        <p className="mt-6 text-sm leading-6 text-muted">
          An administrator reviews the files next. Receiving an upload does not approve it for research use.
        </p>
        <div className="mt-6">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              sessionStorage.removeItem("petlens-receipt");
              sessionStorage.removeItem("petlens-submission-id");
              sessionStorage.removeItem("petlens-upload-token");
              sessionStorage.removeItem("petlens-idempotency-key");
              sessionStorage.removeItem("petlens-file-keys");
              clearSubmissionDraft();
              window.location.reload();
            }}
          >
            Start another submission
          </Button>
        </div>
      </FormFrame>
    );
  }

  return (
    <FormFrame step={step}>
      {step === 1 ? (
        <section>
          <h1 className="text-2xl font-semibold text-navy">Research Data Submission</h1>
          <p className="mt-3 text-sm leading-6 text-muted">
            Please provide your information and research background before submitting your dataset.
          </p>
          <div className="mt-8 space-y-4">
            <TextField
              id="fullName"
              label="Full name"
              value={researcher.fullName}
              error={fieldErrors.fullName}
              autoComplete="name"
              onChange={(value) => setResearcher((current) => ({ ...current, fullName: value }))}
            />
            <TextField
              id="email"
              label="Email"
              type="email"
              hint="Institutional or personal"
              value={researcher.email}
              error={fieldErrors.email}
              autoComplete="email"
              onChange={(value) => setResearcher((current) => ({ ...current, email: value }))}
            />
            <TextField
              id="organizationName"
              label="Organization name"
              value={researcher.organizationName}
              error={fieldErrors.organizationName}
              autoComplete="organization"
              onChange={(value) => setResearcher((current) => ({ ...current, organizationName: value }))}
            />
            <TextField
              id="fieldOfResearch"
              label="Field of research"
              value={researcher.fieldOfResearch}
              error={fieldErrors.fieldOfResearch}
              onChange={(value) => setResearcher((current) => ({ ...current, fieldOfResearch: value }))}
            />
            <div className="space-y-1.5">
              <Label htmlFor="researchDetails">Research details</Label>
              <p id="researchDetails-help" className="text-sm leading-6 text-muted">
                Describe the study these files belong to. Include the question you are investigating, the animals or population (species, breed, age group, and number of subjects), how you recorded the videos (camera view, setting, and the movement or behavior), and which subject, session, or trial each file belongs to.
              </p>
              <textarea
                id="researchDetails"
                value={researcher.researchDetails}
                aria-describedby="researchDetails-help"
                placeholder="Example: Side-view trot trials for 12 adult Labradors, recorded indoors, comparing stance time before and after surgery. Filenames are subject ID, then session."
                onChange={(event) => setResearcher((current) => ({ ...current, researchDetails: event.target.value }))}
                className="min-h-28 w-full border border-line px-3 py-2 text-sm placeholder:text-muted"
              />
              <p className="text-xs text-muted">Optional. Leave blank when the field of research already covers this.</p>
            </div>
            <section className="border border-line" aria-label="Additional researchers">
              <div className="border-b border-line px-4 py-4">
                <h2 className="text-sm font-semibold text-navy">Additional researchers</h2>
                <p className="mt-2 text-sm leading-6 text-muted">
                  Optional. The contact above remains the person responsible for this submission. Add a principal investigator, contributor, or research assistant only when that person should be recorded.
                </p>
              </div>
              <div className="space-y-3 p-4">
                {contributors.map((contributor, index) => (
                  <div key={`${contributor.role}-${index}`} className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
                    <input className="border border-line px-2 py-1" placeholder="Full name" value={contributor.fullName} onChange={(event) => setContributors((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, fullName: event.target.value } : item))} />
                    <input className="border border-line px-2 py-1" placeholder="Email, if known" value={contributor.email} onChange={(event) => setContributors((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, email: event.target.value } : item))} />
                    <select className="border border-line bg-white px-2 py-1" value={contributor.role} onChange={(event) => setContributors((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, role: event.target.value } : item))}>
                      <option value="principal_investigator">Principal investigator</option>
                      <option value="contributor">Contributor</option>
                      <option value="research_assistant">Research assistant</option>
                    </select>
                    <button type="button" className="border border-line px-3 py-1 text-sm" onClick={() => setContributors((current) => current.filter((_, itemIndex) => itemIndex !== index))}>
                      Remove
                    </button>
                  </div>
                ))}
                <button type="button" className="border border-line px-3 py-1 text-sm" onClick={() => setContributors((current) => [...current, { fullName: "", email: "", role: "contributor" }])}>
                  Add researcher
                </button>
              </div>
            </section>
            <Button type="button" onClick={continueToUpload}>
              Continue
            </Button>
          </div>
        </section>
      ) : (
        <section>
          <h1 className="text-2xl font-semibold text-navy">Upload Your Research Data</h1>
          <p className="mt-3 text-sm leading-6 text-muted">
            Add videos and supporting documents together. A ZIP is opened, and each file inside is sorted into videos or documents.
          </p>
            <div className="mt-8 space-y-8">
            <DogPanel dogs={dogs} onChange={setDogs} />
            {dogs.length > 0 && videos.length > 0 ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold text-navy">Assign videos</h2>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const dog = dogs[0];
                      if (!dog) return;
                      setFileDogs(Object.fromEntries(videos.map((video) => [video.clientFileKey, dog.clientRef])));
                    }}
                  >
                    Assign all to the first dog
                  </Button>
                </div>
                <div className="max-h-80 space-y-2 overflow-y-auto border border-line bg-white p-3">
                  {videos.map((video) => (
                    <label key={video.clientFileKey} className="grid gap-2 text-sm sm:grid-cols-[minmax(0,1fr)_12rem] sm:items-center sm:gap-3">
                      <span className="min-w-0 break-all sm:truncate" title={video.name}>
                        {video.name}
                      </span>
                      <select
                        className="border border-line bg-white px-2 py-1"
                        value={fileDogs[video.clientFileKey] ?? ""}
                        onChange={(event) => setFileDogs((current) => ({ ...current, [video.clientFileKey]: event.target.value }))}
                      >
                        <option value="">Unassigned</option>
                        {dogs.map((dog, index) => (
                          <option key={dog.clientRef} value={dog.clientRef}>
                            {dog.label || `Dog ${index + 1}`}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}
            <section className="border border-line" aria-label="Research files">
              <div className="border-b border-line px-4 py-4">
                <h2 className="text-sm font-semibold text-navy">Research files</h2>
                <p className="mt-2 text-sm leading-6 text-muted">
                  Drop MP4, MOV, or AVI videos, supporting documents, or a ZIP. Each file uploads on its own. A ZIP is opened on the server, and Retry sends only the failed file again.
                </p>
              </div>
              <div className="p-4">
                <DropZone
                  id="research-files"
                  title="Videos and documents"
                  detail="Many files at once. A ZIP is unpacked before the files are sorted."
                  icon={
                    <span className="flex items-center gap-1">
                      <FileVideo size={16} aria-hidden="true" />
                      <FileText size={16} aria-hidden="true" />
                    </span>
                  }
                  accept=".mp4,.mov,.avi,.zip,.pdf,.doc,.docx,.txt,.csv,.xls,.xlsx,.ppt,.pptx,video/mp4,video/quicktime,video/x-msvideo,application/zip,application/pdf"
                  multiple
                  disabled={opening}
                  onFiles={(list) => void addResearchFiles(list)}
                />
                {opening ? <p className="mt-3 text-sm text-muted">Opening ZIP…</p> : null}
              </div>
              <div className="space-y-3 border-t border-line px-4 py-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-navy">
                  <FileVideo size={16} aria-hidden="true" />
                  Videos
                </h3>
                <FileQueue files={videos} empty="No videos selected." onRetry={(key) => void retryFile(key)} />
                {videos.map((video) => (
                  <VideoFields
                    key={video.clientFileKey}
                    name={video.name}
                    value={videoMeta[video.clientFileKey] ?? emptyVideoMeta()}
                    catalog={catalog}
                    onChange={(next) => setVideoMeta((current) => ({ ...current, [video.clientFileKey]: next }))}
                  />
                ))}
              </div>
              <div className="space-y-3 border-t border-line px-4 py-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-navy">
                  <FileText size={16} aria-hidden="true" />
                  Documents
                </h3>
                <FileQueue files={documents} empty="No documents selected." onRetry={(key) => void retryFile(key)} />
                {documents.map((document) => (
                  <div key={document.clientFileKey} className="grid gap-2 border border-line p-3 text-sm">
                    <p className="truncate">{document.name}</p>
                    <select
                      className="border border-line bg-white px-2 py-1"
                      value={documentMeta[document.clientFileKey]?.categoryCode ?? ""}
                      onChange={(event) =>
                        setDocumentMeta((current) => ({
                          ...current,
                          [document.clientFileKey]: { categoryCode: event.target.value, description: current[document.clientFileKey]?.description ?? "" },
                        }))
                      }
                    >
                      <option value="">Category not provided</option>
                      {catalog.documentCategories.map((item) => (
                        <option key={item.code} value={item.code}>{item.label}</option>
                      ))}
                    </select>
                    <input
                      className="border border-line px-2 py-1"
                      placeholder="Description, if provided"
                      value={documentMeta[document.clientFileKey]?.description ?? ""}
                      onChange={(event) =>
                        setDocumentMeta((current) => ({
                          ...current,
                          [document.clientFileKey]: { categoryCode: current[document.clientFileKey]?.categoryCode ?? "", description: event.target.value },
                        }))
                      }
                    />
                  </div>
                ))}
              </div>
              {rejected.length > 0 ? (
                <div className="border-t border-line px-4 py-4">
                  <h3 className="text-sm font-semibold text-navy">Not included</h3>
                  <ul className="mt-3 max-h-48 space-y-2 overflow-y-auto">
                    {rejected.map((item) => (
                      <li key={item.key} className="flex items-start justify-between gap-3 text-sm">
                        <span className="min-w-0">
                          <span className="block truncate text-navy" title={item.name}>
                            {item.name}
                          </span>
                          <span className="mt-0.5 block text-xs text-danger">{item.reason}</span>
                        </span>
                        <Button type="button" variant="outline" size="sm" onClick={() => setRejected((current) => current.filter((entry) => entry.key !== item.key))}>
                          Remove
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
            <div className="space-y-1.5">
              <Label htmlFor="notes">Additional notes</Label>
              <div id="notes-help" className="space-y-2 text-sm leading-6 text-muted">
                <p>Describe the issue the dog is having, what the files cover, and what the videos show.</p>
                <ul className="list-disc space-y-1 pl-5">
                  <li>The dog&apos;s issue: which problem it is, the signs, and how they show up in movement.</li>
                  <li>The files, in moderate detail: what each document discusses and the points it makes.</li>
                  <li>The videos: the camera view, the gait or behavior recorded, and the movement you want reviewed.</li>
                </ul>
              </div>
              <textarea
                id="notes"
                value={notes}
                required
                aria-required="true"
                aria-invalid={notesError ? true : undefined}
                aria-describedby={notesError ? "notes-help notes-error" : "notes-help"}
                placeholder="Example: A Labrador is short-striding on the left forelimb after surgery. The protocol covers the walkway and trial order. Side and front trot videos show a shorter left stride."
                onChange={(event) => {
                  setNotes(event.target.value);
                  if (notesError) setNotesError(null);
                }}
                className="min-h-36 w-full border border-line px-3 py-2 text-sm placeholder:text-muted"
              />
              {notesError ? (
                <p id="notes-error" className="text-sm text-danger">
                  {notesError}
                </p>
              ) : (
                <p className="text-xs text-muted">Required</p>
              )}
            </div>
            <div className="border border-line bg-surface px-4 py-4">
              <h2 className="text-sm font-semibold text-navy">Summary</h2>
              <p className="mt-2 text-sm leading-6 text-muted">
                {permissionsConfigured
                  ? "Permission codes are configured. Leaving one blank does not grant dataset access."
                  : "Usage permission codes have not been supplied yet. Leaving them blank does not grant dataset access."}
              </p>
              <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                <SummaryItem label="Name" value={researcher.fullName} />
                <SummaryItem label="Email" value={researcher.email} />
                <SummaryItem label="Organization" value={researcher.organizationName} />
                <SummaryItem label="Field" value={researcher.fieldOfResearch} />
                <SummaryItem label="Research details" value={researcher.researchDetails.trim() || "Not entered"} />
                <SummaryItem label="Video count" value={String(videos.length)} />
                <SummaryItem label="Document count" value={String(documents.length)} />
                <SummaryItem label="Dogs" value={dogs.length === 0 ? "None added" : dogs.map((dog, index) => dog.label.trim() || `Dog ${index + 1}`).join(", ")} />
                <SummaryItem label="Additional researchers" value={contributors.length === 0 ? "None added" : contributors.map((person) => person.fullName.trim() || "Unnamed researcher").join(", ")} />
                <SummaryItem label="Notes" value={notes.trim() || "Not entered"} />
              </dl>
            </div>
            <ConsentStep body={consentBody} checked={consent} blocked={consentBlocked} onChange={setConsent} />
            {notice ? (
              <p className="flex items-start gap-2 border border-line bg-white px-4 py-3 text-sm text-navy" role="alert">
                <AlertCircle size={16} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
                {notice}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-3">
              <Button type="button" variant="outline" onClick={() => setStep(1)}>
                Back
              </Button>
              <Button type="button" onClick={submit} disabled={pending || opening}>
                {pending ? "Submitting" : "Submit Research Data"}
              </Button>
              {awaitingPartial ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending || opening}
                  onClick={() => void recordSavedFiles()}
                >
                  Record the files that were saved
                </Button>
              ) : null}
            </div>
          </div>
        </section>
      )}
    </FormFrame>
  );
}

function FormFrame({ step, children }: { step: 1 | 2; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-surface px-4 py-12">
      <div className={cn("mx-auto w-full border border-line bg-white p-6 shadow-sm sm:p-10", step === 1 ? "max-w-xl" : "max-w-3xl")}>
        <div className="mb-8 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center bg-navy text-sm font-semibold text-white">PL</span>
          <span className="text-sm font-semibold text-navy">PetLens</span>
        </div>
        <Progress step={step} />
        <div className="mt-8">{children}</div>
      </div>
    </div>
  );
}

function Progress({ step }: { step: 1 | 2 }) {
  const items = [
    { number: 1, label: "Researcher Information" },
    { number: 2, label: "Upload Dataset" },
  ] as const;
  return (
    <ol className="flex items-center gap-3" aria-label="Progress">
      {items.map((item, index) => (
        <li key={item.number} className="flex min-w-0 items-center gap-3">
          {index > 0 ? <span className="hidden h-px w-8 bg-line sm:block" /> : null}
          <span
            className={cn(
              "flex h-7 w-7 shrink-0 items-center justify-center border text-xs font-semibold",
              step === item.number ? "border-navy bg-navy text-white" : step > item.number ? "border-teal text-teal" : "border-line text-muted",
            )}
          >
            {item.number}
          </span>
          <span className={cn("truncate text-sm", step === item.number ? "font-semibold text-navy" : "text-muted")}>{item.label}</span>
        </li>
      ))}
    </ol>
  );
}

function TextField({
  id,
  label,
  value,
  onChange,
  error,
  hint,
  type = "text",
  autoComplete,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: string;
  type?: string;
  autoComplete?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type={type} value={value} autoComplete={autoComplete} onChange={(event) => onChange(event.target.value)} />
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}

function DropZone({
  id,
  title,
  detail,
  icon,
  accept,
  multiple,
  disabled = false,
  onFiles,
}: {
  id: string;
  title: string;
  detail: string;
  icon: React.ReactNode;
  accept: string;
  multiple: boolean;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
}) {
  const [dragging, setDragging] = useState(false);
  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (disabled) return;
        onFiles(Array.from(event.dataTransfer.files));
      }}
      className={cn("border border-dashed px-6 py-12 text-center", dragging ? "border-teal bg-surface" : "border-line bg-white")}
    >
      <div className="mx-auto flex h-9 w-9 items-center justify-center border border-line text-navy">{icon}</div>
      <p className="mt-3 text-sm font-semibold text-navy">{title}</p>
      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">{detail}</p>
      <div className="mt-4">
        <input
          id={id}
          className="sr-only"
          type="file"
          accept={accept}
          multiple={multiple}
          disabled={disabled}
          onChange={(event) => {
            onFiles(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
        <Button asChild variant="outline" disabled={disabled}>
          <label htmlFor={id}>
            <Upload size={15} aria-hidden="true" />
            Select files
          </label>
        </Button>
      </div>
    </div>
  );
}

function providedNumber(status: DogDraft["ageStatus"], value: string) {
  if (status !== "provided" || !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function dogNumberProblem(dog: DogDraft) {
  if (dog.ageStatus === "provided" && (!dog.ageMonths.trim() || !Number.isFinite(Number(dog.ageMonths)))) {
    return "Enter the dog age in months, or mark age as unknown or not provided.";
  }
  if (dog.weightStatus === "provided" && (!dog.weightKg.trim() || !Number.isFinite(Number(dog.weightKg)))) {
    return "Enter the dog weight in kilograms, or mark weight as unknown or not provided.";
  }
  return null;
}

function describeIncomingFile(file: File, nextKey: (name: string) => string, clientKey: (entryName: string) => string): Promise<{
  videos: LocalFile[];
  documents: LocalFile[];
  rejected: RejectedFile[];
}> {
  return classifyBrowserFile(file, nextKey, clientKey);
}

async function classifyBrowserFile(file: File, nextKey: (name: string) => string, clientKey: (entryName: string) => string) {
  const header = new Uint8Array(await file.slice(0, Math.min(4, file.size)).arrayBuffer());
  const sourceKey = nextKey(file.name);
  if (hasZipMagic(header) || file.name.toLowerCase().endsWith(".zip")) {
    if (!hasZipMagic(header)) {
      return { videos: [], documents: [], rejected: [{ key: nextKey(file.name), name: file.name, reason: "This file is not a valid ZIP archive." }] };
    }
    try {
      const entries = await listZipEntries(file);
      return entriesToQueue(file, sourceKey, entries, nextKey, clientKey, clientKey(file.name));
    } catch {
      const archiveKey = clientKey(file.name);
      return { videos: [queuedFile(file, sourceKey, file.name, file.size, "video", nextKey, archiveKey, archiveKey)], documents: [], rejected: [] };
    }
  }
  const classified = classifyDatasetFile(file.name, file.size);
  if (classified.kind === "rejected") {
    return { videos: [], documents: [], rejected: [{ key: nextKey(file.name), name: file.name, reason: classified.reason }] };
  }
  const item = queuedFile(file, sourceKey, file.name, file.size, classified.kind, nextKey, clientKey(file.name));
  return classified.kind === "video"
    ? { videos: [item], documents: [], rejected: [] }
    : { videos: [], documents: [item], rejected: [] };
}

function entriesToQueue(
  file: File,
  sourceKey: string,
  entries: { name: string; uncompressedSize: number }[],
  nextKey: (name: string) => string,
  clientKey: (entryName: string) => string,
  archiveKey: string,
) {
  const videos: LocalFile[] = [];
  const documents: LocalFile[] = [];
  const rejected: RejectedFile[] = [];
  for (const entry of entries) {
    const name = entry.name.replaceAll("\\", "/");
    const problem = archiveEntryProblem(name);
    if (problem) {
      rejected.push({ key: nextKey(name), name, reason: problem });
      continue;
    }
    const classified = classifyDatasetFile(name, entry.uncompressedSize);
    if (classified.kind === "rejected") {
      rejected.push({ key: nextKey(name), name, reason: classified.reason });
      continue;
    }
    const item = queuedFile(file, sourceKey, name, entry.uncompressedSize, classified.kind, nextKey, clientKey(name), archiveKey);
    if (classified.kind === "video") videos.push(item);
    else documents.push(item);
  }
  if (entries.length === 0) {
    rejected.push({ key: nextKey(file.name), name: file.name, reason: "The archive does not contain any files." });
  }
  return { videos, documents, rejected };
}

function queuedFile(
  file: File,
  sourceKey: string,
  name: string,
  size: number,
  kind: "video" | "document",
  nextKey: (name: string) => string,
  clientFileKey: string,
  archiveKey?: string,
): LocalFile {
  return {
    key: nextKey(name),
    name,
    sourceKey,
    sourceName: file.name,
    file,
    size,
    status: "waiting",
    error: null,
    uploadedBytes: 0,
    kind,
    clientFileKey,
    archiveKey,
  };
}

function setUploadBytes(sourceKey: string, uploadedBytes: number, publish: (items: LocalFile[]) => void, current: LocalFile[]) {
  publish(
    current.map((item) =>
      item.sourceKey === sourceKey && item.status !== "uploaded" ? { ...item, uploadedBytes, status: "uploading" } : item,
    ),
  );
}

async function uploadChunked(submissionId: string, token: string, source: LocalFile, publish: (items: LocalFile[]) => void, current: () => LocalFile[]) {
  const started = await fetch("/api/uploads", {
    method: "POST",
    headers: { "content-type": "application/json", "x-petlens-upload-token": token },
    body: JSON.stringify({
      submissionId,
      name: source.name,
      size: source.size,
      mime: source.file.type || "application/octet-stream",
      clientFileKey: source.clientFileKey,
      relativePath: source.name,
    }),
  });
  const startBody = (await started.json()) as {
    ok?: boolean;
    uploadId?: string;
    uploadedBytes?: number;
    complete?: boolean;
    fileId?: string;
    message?: string;
    direct?: { mode: "direct"; parts: Array<{ partNumber: number; url: string; start: number; end: number }> } | null;
  };
  if (!started.ok || !startBody.uploadId) throw new Error(startBody.message || "The upload was not started.");
  if (startBody.complete && startBody.fileId) {
    return [{ name: source.name, ok: true as const, fileId: startBody.fileId, kind: source.kind, size: source.size }];
  }
  if (startBody.direct?.parts?.length) {
    const uploadedParts: Array<{ partNumber: number; etag: string }> = [];
    for (const part of startBody.direct.parts) {
      const response = await fetch(part.url, { method: "PUT", body: source.file.slice(part.start, part.end) });
      if (!response.ok) throw new Error("Storage did not accept an upload part.");
      const etag = response.headers.get("etag");
      if (!etag) throw new Error("Storage did not confirm an upload part.");
      uploadedParts.push({ partNumber: part.partNumber, etag });
      setUploadBytes(source.sourceKey, part.end, publish, current());
    }
    const completed = await fetch(`/api/uploads/${startBody.uploadId}/complete`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-petlens-upload-token": token },
      body: JSON.stringify({ parts: uploadedParts }),
    });
    const done = (await completed.json()) as { ok?: boolean; fileId?: string; message?: string };
    if (!completed.ok || !done.fileId) throw new Error(done.message || "Storage did not finish the upload.");
    return [{ name: source.name, ok: true as const, fileId: done.fileId, kind: source.kind, size: source.size }];
  }
  let offset = Number(startBody.uploadedBytes) || 0;
  if (offset >= source.size) throw new Error(startBody.message || "The file is stored for retry. Drive has not finished.");
  setUploadBytes(source.sourceKey, offset, publish, current());
  let fileId = startBody.fileId;
  while (offset < source.size) {
    const range = nextChunkRange(offset, source.size, DRIVE_CHUNK_MULTIPLE);
    if (!range) throw new Error("The upload chunk was not readable.");
    const response = await fetch(`/api/uploads/${startBody.uploadId}`, {
      method: "PUT",
      headers: { "content-range": `bytes ${range.start}-${range.end}/${source.size}`, "x-petlens-upload-token": token },
      body: source.file.slice(range.start, range.end + 1),
    });
    const body = (await response.json()) as { ok?: boolean; uploadedBytes?: number; fileId?: string; message?: string; complete?: boolean };
    if (!response.ok) throw new Error(body.message || "Drive did not accept the upload chunk.");
    offset = Number(body.uploadedBytes) || range.end + 1;
    fileId = body.fileId || fileId;
    setUploadBytes(source.sourceKey, offset, publish, current());
    if (body.complete && fileId) break;
  }
  if (!fileId) throw new Error("Drive did not store the file.");
  return [{ name: source.name, ok: true as const, fileId, kind: source.kind, size: source.size }];
}

function uploadZip(submissionId: string, token: string, source: LocalFile, grouped: LocalFile[], publish: (items: LocalFile[]) => void, current: () => LocalFile[]) {
  return new Promise<FileOutcome[]>((resolve, reject) => {
    const form = new FormData();
    form.set("submissionId", submissionId);
    form.set("uploadToken", token);
    form.set("clientFileKey", source.archiveKey ?? source.clientFileKey);
    form.set("entries", JSON.stringify(grouped.map((item) => ({ name: item.name, clientFileKey: item.clientFileKey }))));
    form.set("size", String(source.file.size));
    form.append("file", source.file, source.sourceName);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/submissions");
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || event.total <= 0) return;
      const transferred = event.loaded >= event.total ? event.total - 1 : event.loaded;
      setUploadBytes(source.sourceKey, Math.max(transferred, 0), publish, current());
    };
    xhr.onload = () => {
      const result = JSON.parse(xhr.responseText) as { ok?: boolean; files?: { name: string; ok: boolean; fileId?: string; message?: string; kind?: LocalFile["kind"]; size?: number }[]; message?: string };
      if (!(xhr.status >= 200 && xhr.status < 300 && result.files?.some((file) => file.ok && file.fileId))) {
        reject(new Error(result.message || "The file was not uploaded."));
        return;
      }
      void waitForArchiveEntries(submissionId, token, grouped).then(resolve, reject);
    };
    xhr.onerror = () => reject(new Error("The file was not uploaded."));
    xhr.send(form);
  });
}

async function waitForArchiveEntries(submissionId: string, token: string, grouped: LocalFile[]) {
  for (let attempt = 0; attempt < 450; attempt += 1) {
    const response = await fetch(`/api/uploads?submissionId=${encodeURIComponent(submissionId)}`, {
      headers: { "x-petlens-upload-token": token },
    });
    const body = (await response.json()) as {
      uploads?: { clientFileKey?: string; complete?: boolean; fileId?: string | null; name?: string; size?: number; category?: string; sourceArchiveKey?: string | null }[];
      archives?: { clientFileKey?: string; status?: string; message?: string | null }[];
    };
    const archiveKey = grouped[0]?.archiveKey ?? grouped[0]?.clientFileKey;
    const archives = body.archives ?? [];
    const failed = archives.find((archive) => (archive.clientFileKey === archiveKey || !archive.clientFileKey) && (archive.status === "failed" || archive.status === "rejected"));
    if (failed) throw new Error(failed.message || "Archive extraction failed.");
    const pending = archives.some((archive) => archive.status !== "extracted" && archive.status !== "rejected");
    const uploads = body.uploads ?? [];
    const previewed = grouped.some((item) => item.archiveKey && item.name !== item.sourceName);
    const outcomes = previewed
      ? grouped.map((item) => {
          const stored = uploads.find((upload) => upload.clientFileKey === item.clientFileKey && upload.complete && upload.fileId);
          return {
            name: item.name,
            ok: Boolean(stored),
            fileId: stored?.fileId ?? undefined,
            kind: item.kind,
            size: item.size,
            clientFileKey: item.clientFileKey,
            message: stored ? undefined : "Archive extraction is not finished.",
          };
        })
      : uploads
          .filter((upload) => upload.sourceArchiveKey === archiveKey && upload.complete && upload.fileId && upload.category !== "archive")
          .map((upload) => ({
            name: upload.name ?? "extracted file",
            ok: true as const,
            fileId: upload.fileId ?? undefined,
            kind: upload.category === "document" ? "document" as const : "video" as const,
            size: upload.size,
            clientFileKey: upload.clientFileKey,
          }));
    if (!pending && outcomes.length > 0 && outcomes.every((item) => item.ok)) return outcomes;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error("Archive extraction is not finished.");
}

function FileQueue({
  files,
  empty,
  onRetry,
}: {
  files: LocalFile[];
  empty: string;
  onRetry: (key: string) => void;
}) {
  const completed = files.filter((item) => item.status === "uploaded").length;
  const failed = files.filter((item) => item.status === "failed").length;
  const remaining = Math.max(files.length - completed - failed, 0);
  const totalBytes = files.reduce((sum, item) => sum + item.size, 0);
  const transferred = files.reduce((sum, item) => sum + (item.status === "uploaded" ? item.size : item.uploadedBytes), 0);
  const percent = uploadPercent(transferred, totalBytes);
  const [scrollTop, setScrollTop] = useState(0);
  const rowHeight = 64;
  const viewport = 320;
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - 2);
  const windowSize = Math.ceil(viewport / rowHeight) + 6;
  const visible = useMemo(() => files.slice(start, start + windowSize), [files, start, windowSize]);

  return (
    <div>
      <dl className="mb-3 grid gap-3 text-sm sm:grid-cols-5">
        <Count label="Count" value={String(files.length)} />
        <Count label="Overall progress" value={files.length === 0 ? "No files" : `${percent}%`} />
        <Count label="Completed" value={String(completed)} />
        <Count label="Remaining" value={String(remaining)} />
        <Count label="Failed" value={String(failed)} />
      </dl>
      <div className="h-2 border border-line bg-white">
        <div className="h-full bg-teal" style={{ width: `${percent}%` }} />
      </div>
      <div
        className="mt-3 max-h-80 overflow-y-auto border border-line bg-white"
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        {files.length === 0 ? (
          <p className="px-4 py-3 text-sm text-muted">{empty}</p>
        ) : (
          <div className="relative" style={{ height: files.length * rowHeight }}>
            {visible.map((item, index) => (
              <div
                key={item.key}
                className="absolute inset-x-0 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b border-line px-4 text-sm sm:grid-cols-[minmax(0,1fr)_5.5rem_6.5rem_auto]"
                style={{ top: (start + index) * rowHeight, height: rowHeight }}
              >
                <span className="min-w-0 truncate text-navy" title={item.name}>
                  {item.name}
                  {item.error ? <span className="mt-0.5 block truncate text-xs text-danger">{item.error}</span> : null}
                </span>
                <span className="text-muted sm:hidden">{formatFileSize(item.size)} · {statusLabel(item)}</span>
                <span className="hidden text-muted sm:inline">{formatFileSize(item.size)}</span>
                <span className="hidden text-muted sm:inline">{statusLabel(item)}</span>
                {item.status === "failed" ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => onRetry(item.key)}>
                    Retry
                  </Button>
                ) : (
                  <span />
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function statusLabel(item: LocalFile) {
  if (item.status === "uploaded") return "Uploaded";
  if (item.status === "uploading") return `Uploading ${uploadPercent(item.uploadedBytes, item.size)}%`;
  if (item.status === "failed") return "Failed";
  return "Waiting";
}

function Count({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-line bg-white px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 font-semibold text-navy">{value}</dd>
    </div>
  );
}

let receiptCache: { raw: string | null; value: Extract<SubmitResponse, { saved: true }> | null } = { raw: null, value: null };

function subscribeReceipt() {
  return () => undefined;
}

function readReceiptSnapshot() {
  const raw = sessionStorage.getItem("petlens-receipt");
  if (raw === receiptCache.raw) return receiptCache.value;
  let value: Extract<SubmitResponse, { saved: true }> | null = null;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Extract<SubmitResponse, { saved: true }>;
      if (parsed.saved && parsed.submissionId) value = parsed;
    } catch {
      sessionStorage.removeItem("petlens-receipt");
    }
  }
  receiptCache = { raw, value };
  return value;
}

function SummaryItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="mt-1 break-all text-navy">{value}</dd>
    </div>
  );
}

type FieldStatus = "provided" | "unknown" | "not_provided" | "not_applicable";
type Catalog = {
  surfaces: Array<{ code: string; label: string }>;
  cameraAngles: Array<{ code: string; label: string }>;
  gaitTypes: Array<{ code: string; label: string }>;
  documentCategories: Array<{ code: string; label: string }>;
  movementDirections: Array<{ code: string; label: string }>;
  cameraPositions: Array<{ code: string; label: string }>;
  videoQualities: Array<{ code: string; label: string }>;
  lightingConditions: Array<{ code: string; label: string }>;
};
type VideoMeta = {
  recordedOn: string | null;
  recordedOnStatus: FieldStatus;
  surfaceCode: string | null;
  surfaceStatus: FieldStatus;
  cameraAngleCode: string | null;
  cameraAngleStatus: FieldStatus;
  gaitTypeCode: string | null;
  gaitTypeStatus: FieldStatus;
  isSlowMotion: boolean | null;
  isSlowMotionStatus: FieldStatus;
  movementDirectionCode: string | null;
  movementDirectionStatus: FieldStatus;
  visibleLimbs: string | null;
  visibleLimbsStatus: FieldStatus;
  wholeDogVisible: boolean | null;
  wholeDogVisibleStatus: FieldStatus;
  cameraPositionCode: string | null;
  cameraPositionStatus: FieldStatus;
  videoQualityCode: string | null;
  videoQualityStatus: FieldStatus;
  lightingCode: string | null;
  lightingStatus: FieldStatus;
  recordingDevice: string | null;
  recordingDeviceStatus: FieldStatus;
};
type DocumentMeta = { categoryCode: string; description: string };

function emptyVideoMeta(): VideoMeta {
  return {
    recordedOn: null,
    recordedOnStatus: "not_provided",
    surfaceCode: null,
    surfaceStatus: "not_provided",
    cameraAngleCode: null,
    cameraAngleStatus: "not_provided",
    gaitTypeCode: null,
    gaitTypeStatus: "not_provided",
    isSlowMotion: null,
    isSlowMotionStatus: "not_provided",
    movementDirectionCode: null,
    movementDirectionStatus: "not_provided",
    visibleLimbs: null,
    visibleLimbsStatus: "not_provided",
    wholeDogVisible: null,
    wholeDogVisibleStatus: "not_provided",
    cameraPositionCode: null,
    cameraPositionStatus: "not_provided",
    videoQualityCode: null,
    videoQualityStatus: "not_provided",
    lightingCode: null,
    lightingStatus: "not_provided",
    recordingDevice: null,
    recordingDeviceStatus: "not_provided",
  };
}

function VideoFields({
  name,
  value,
  catalog,
  onChange,
}: {
  name: string;
  value: VideoMeta;
  catalog: Catalog;
  onChange: (value: VideoMeta) => void;
}) {
  return (
    <div className="grid gap-2 border border-line p-3 text-sm">
      <p className="truncate font-medium text-navy">{name}</p>
      <label className="grid gap-1">
        Recording date
        <select
          className="border border-line bg-white px-2 py-1"
          value={value.recordedOnStatus}
          onChange={(event) => onChange({ ...value, recordedOnStatus: event.target.value as FieldStatus, recordedOn: event.target.value === "provided" ? value.recordedOn : null })}
        >
          <option value="not_provided">not provided</option>
          <option value="unknown">unknown</option>
          <option value="provided">provided</option>
          <option value="not_applicable">not applicable</option>
        </select>
        {value.recordedOnStatus === "provided" ? (
          <input className="border border-line px-2 py-1" type="date" value={value.recordedOn ?? ""} onChange={(event) => onChange({ ...value, recordedOn: event.target.value || null })} />
        ) : null}
      </label>
      <CodeField label="Surface" status={value.surfaceStatus} code={value.surfaceCode} options={catalog.surfaces} onChange={(surfaceStatus, surfaceCode) => onChange({ ...value, surfaceStatus, surfaceCode })} />
      <CodeField label="Camera angle" status={value.cameraAngleStatus} code={value.cameraAngleCode} options={catalog.cameraAngles} onChange={(cameraAngleStatus, cameraAngleCode) => onChange({ ...value, cameraAngleStatus, cameraAngleCode })} />
      <CodeField label="Gait type" status={value.gaitTypeStatus} code={value.gaitTypeCode} options={catalog.gaitTypes} onChange={(gaitTypeStatus, gaitTypeCode) => onChange({ ...value, gaitTypeStatus, gaitTypeCode })} />
      <label className="grid gap-1">
        Slow motion
        <select
          className="border border-line bg-white px-2 py-1"
          value={value.isSlowMotionStatus}
          onChange={(event) => onChange({ ...value, isSlowMotionStatus: event.target.value as FieldStatus, isSlowMotion: event.target.value === "provided" ? value.isSlowMotion : null })}
        >
          <option value="not_provided">not provided</option>
          <option value="unknown">unknown</option>
          <option value="provided">provided</option>
          <option value="not_applicable">not applicable</option>
        </select>
        {value.isSlowMotionStatus === "provided" ? (
          <select className="border border-line bg-white px-2 py-1" value={value.isSlowMotion == null ? "" : value.isSlowMotion ? "yes" : "no"} onChange={(event) => onChange({ ...value, isSlowMotion: event.target.value === "" ? null : event.target.value === "yes" })}>
            <option value="">Choose</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
        ) : null}
      </label>
      <CodeField label="Movement direction" status={value.movementDirectionStatus} code={value.movementDirectionCode} options={catalog.movementDirections ?? []} onChange={(movementDirectionStatus, movementDirectionCode) => onChange({ ...value, movementDirectionStatus, movementDirectionCode })} />
      <CodeField label="Camera position" status={value.cameraPositionStatus} code={value.cameraPositionCode} options={catalog.cameraPositions ?? []} onChange={(cameraPositionStatus, cameraPositionCode) => onChange({ ...value, cameraPositionStatus, cameraPositionCode })} />
      <CodeField label="Video quality" status={value.videoQualityStatus} code={value.videoQualityCode} options={catalog.videoQualities ?? []} onChange={(videoQualityStatus, videoQualityCode) => onChange({ ...value, videoQualityStatus, videoQualityCode })} />
      <CodeField label="Lighting" status={value.lightingStatus} code={value.lightingCode} options={catalog.lightingConditions ?? []} onChange={(lightingStatus, lightingCode) => onChange({ ...value, lightingStatus, lightingCode })} />
      <label className="grid gap-1">
        Visible limbs
        <select
          className="border border-line bg-white px-2 py-1"
          value={value.visibleLimbsStatus}
          onChange={(event) => onChange({ ...value, visibleLimbsStatus: event.target.value as FieldStatus, visibleLimbs: event.target.value === "provided" ? value.visibleLimbs : null })}
        >
          <option value="not_provided">not provided</option>
          <option value="unknown">unknown</option>
          <option value="provided">provided</option>
          <option value="not_applicable">not applicable</option>
        </select>
        {value.visibleLimbsStatus === "provided" ? (
          <span className="flex flex-wrap gap-3">
            {[
              ["front_left", "Front left"],
              ["front_right", "Front right"],
              ["hind_left", "Hind left"],
              ["hind_right", "Hind right"],
            ].map(([code, label]) => {
              const selected = (value.visibleLimbs ?? "").split(",").filter(Boolean);
              return (
                <label key={code} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={selected.includes(code)}
                    onChange={(event) => {
                      const next = event.target.checked ? [...selected, code] : selected.filter((item) => item !== code);
                      onChange({ ...value, visibleLimbs: next.sort().join(",") || null });
                    }}
                  />
                  {label}
                </label>
              );
            })}
          </span>
        ) : null}
      </label>
      <label className="grid gap-1">
        Whole dog visible
        <select
          className="border border-line bg-white px-2 py-1"
          value={value.wholeDogVisibleStatus}
          onChange={(event) => onChange({ ...value, wholeDogVisibleStatus: event.target.value as FieldStatus, wholeDogVisible: event.target.value === "provided" ? value.wholeDogVisible : null })}
        >
          <option value="not_provided">not provided</option>
          <option value="unknown">unknown</option>
          <option value="provided">provided</option>
          <option value="not_applicable">not applicable</option>
        </select>
        {value.wholeDogVisibleStatus === "provided" ? (
          <select className="border border-line bg-white px-2 py-1" value={value.wholeDogVisible == null ? "" : value.wholeDogVisible ? "yes" : "no"} onChange={(event) => onChange({ ...value, wholeDogVisible: event.target.value === "" ? null : event.target.value === "yes" })}>
            <option value="">Choose</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
        ) : null}
      </label>
      <label className="grid gap-1">
        Recording device
        <select
          className="border border-line bg-white px-2 py-1"
          value={value.recordingDeviceStatus}
          onChange={(event) => onChange({ ...value, recordingDeviceStatus: event.target.value as FieldStatus, recordingDevice: event.target.value === "provided" ? value.recordingDevice : null })}
        >
          <option value="not_provided">not provided</option>
          <option value="unknown">unknown</option>
          <option value="provided">provided</option>
          <option value="not_applicable">not applicable</option>
        </select>
        {value.recordingDeviceStatus === "provided" ? (
          <input className="border border-line px-2 py-1" value={value.recordingDevice ?? ""} onChange={(event) => onChange({ ...value, recordingDevice: event.target.value || null })} />
        ) : null}
      </label>
    </div>
  );
}

function CodeField({
  label,
  status,
  code,
  options,
  onChange,
}: {
  label: string;
  status: FieldStatus;
  code: string | null;
  options: Array<{ code: string; label: string }>;
  onChange: (status: FieldStatus, code: string | null) => void;
}) {
  return (
    <label className="grid gap-1">
      {label}
      <select className="border border-line bg-white px-2 py-1" value={status} onChange={(event) => onChange(event.target.value as FieldStatus, event.target.value === "provided" ? code : null)}>
        <option value="not_provided">not provided</option>
        <option value="unknown">unknown</option>
        <option value="provided">provided</option>
        <option value="not_applicable">not applicable</option>
      </select>
      {status === "provided" ? (
        <select className="border border-line bg-white px-2 py-1" value={code ?? ""} onChange={(event) => onChange("provided", event.target.value || null)}>
          <option value="">Choose</option>
          {options.map((item) => (
            <option key={item.code} value={item.code}>{item.label}</option>
          ))}
        </select>
      ) : null}
    </label>
  );
}
