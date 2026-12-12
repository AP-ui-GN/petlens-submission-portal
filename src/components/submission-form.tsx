"use client";

import { useMemo, useRef, useState } from "react";
import { AlertCircle, FileText, FileVideo, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatFileSize } from "@/lib/files";
import { notesSchema } from "@/lib/notes";
import { mimeTypeFor, sortUploadBytes } from "@/lib/research-files";
import { researcherSchema, type Researcher } from "@/lib/researcher";
import { isSavedSubmission, type SubmitResponse } from "@/server/google/config";
import { cn } from "@/lib/utils";

type LocalFile = {
  key: string;
  name: string;
  file: File;
  error: string | null;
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

export function SubmissionForm() {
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
  const [submissionId, setSubmissionId] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const videoFailures = videos.filter((item) => item.error).length;
  const documentFailures = documents.filter((item) => item.error).length;

  function nextKey(name: string) {
    fileKey.current += 1;
    return `${name}-${fileKey.current}`;
  }

  async function addResearchFiles(list: File[]) {
    if (list.length === 0 || openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    setNotice(null);
    try {
      const sorted = await sortUploadBytes(
        await Promise.all(
          list.map(async (file) => ({
            name: file.name,
            bytes: new Uint8Array(await file.arrayBuffer()),
          })),
        ),
      );
      const videoFiles = sorted.videos.map((file) => toLocalFile(file, nextKey(file.name)));
      const documentFiles = sorted.documents.map((file) => toLocalFile(file, nextKey(file.name)));
      const rejectedFiles = sorted.rejected.map((file) => ({ key: nextKey(file.name), name: file.name, reason: file.reason }));
      setVideos((current) => [...current, ...videoFiles]);
      setDocuments((current) => [...current, ...documentFiles]);
      setRejected((current) => [...current, ...rejectedFiles]);
    } finally {
      openingRef.current = false;
      setOpening(false);
    }
  }

  function continueToUpload() {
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
    setFieldErrors({});
    setResearcher(parsed.data);
    setNotice(null);
    setStep(2);
  }

  async function submit() {
    setNotice(null);
    setSubmissionId(null);
    const parsedNotes = notesSchema.safeParse(notes);
    const nextNotesError = parsedNotes.success ? null : (parsedNotes.error.issues[0]?.message ?? "Add the required notes.");
    setNotesError(nextNotesError);
    const videoProblem = videos.length === 0 || videos.some((item) => item.error);
    if (videoProblem) {
      setNotice("Add video files before submitting. Nothing was saved.");
    }
    if (!parsedNotes.success || videoProblem) return;
    setPending(true);
    try {
      const check = await fetch("/api/submissions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ intent: "check" }),
      });
      const status = (await check.json()) as SubmitResponse;
      if (!isSavedSubmission(status) && (!status.ok || status.saved || !status.connected)) {
        setNotice("message" in status ? status.message : "The submission was not saved.");
        return;
      }
      const form = new FormData();
      form.set(
        "record",
        JSON.stringify({
          ...researcher,
          notes,
        }),
      );
      for (const item of videos) form.append("videos", item.file, item.name);
      for (const item of documents.filter((entry) => !entry.error)) form.append("documents", item.file, item.name);
      const response = await fetch("/api/submissions", { method: "POST", body: form });
      const result = (await response.json()) as SubmitResponse;
      if (isSavedSubmission(result)) {
        setSubmissionId(result.submissionId);
        return;
      }
      setNotice("message" in result ? result.message : "The submission was not saved.");
    } catch {
      setNotice("The submission was not saved.");
    } finally {
      setPending(false);
    }
  }

  if (submissionId) {
    return (
      <FormFrame step={2}>
        <h1 className="text-2xl font-semibold text-navy">Submission received</h1>
        <p className="mt-3 text-sm text-muted">The files and the sheet row were saved.</p>
        <p className="mt-6 text-sm text-navy">
          Submission ID <span className="font-semibold">{submissionId}</span>
        </p>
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
            <section className="border border-line" aria-label="Research files">
              <div className="border-b border-line px-4 py-4">
                <h2 className="text-sm font-semibold text-navy">Research files</h2>
                <p className="mt-2 text-sm leading-6 text-muted">
                  Drop MP4, MOV, or AVI videos, supporting documents, or a ZIP. The ZIP is opened and the files inside are split into the lists below.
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
                <FileQueue
                  files={videos}
                  empty="No videos selected."
                  completed={0}
                  failed={videoFailures}
                  onRetry={(key) => setVideos((current) => current.filter((item) => item.key !== key))}
                />
              </div>
              <div className="space-y-3 border-t border-line px-4 py-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-navy">
                  <FileText size={16} aria-hidden="true" />
                  Documents
                </h3>
                <FileQueue
                  files={documents}
                  empty="No documents selected."
                  completed={0}
                  failed={documentFailures}
                  onRetry={(key) => setDocuments((current) => current.filter((item) => item.key !== key))}
                />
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
              <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                <SummaryItem label="Name" value={researcher.fullName} />
                <SummaryItem label="Email" value={researcher.email} />
                <SummaryItem label="Organization" value={researcher.organizationName} />
                <SummaryItem label="Field" value={researcher.fieldOfResearch} />
                <SummaryItem label="Video count" value={String(videos.length)} />
                <SummaryItem label="Document count" value={String(documents.length)} />
              </dl>
            </div>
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

function toLocalFile(file: { name: string; bytes: Uint8Array; error: string | null }, key: string): LocalFile {
  const leaf = file.name.split("/").pop() || file.name;
  const copy = new ArrayBuffer(file.bytes.byteLength);
  new Uint8Array(copy).set(file.bytes);
  return {
    key,
    name: file.name,
    file: new File([copy], leaf, { type: mimeTypeFor(file.name) }),
    error: file.error,
  };
}

function FileQueue({
  files,
  empty,
  completed,
  failed,
  onRetry,
}: {
  files: LocalFile[];
  empty: string;
  completed: number;
  failed: number;
  onRetry: (key: string) => void;
}) {
  const [scrollTop, setScrollTop] = useState(0);
  const rowHeight = 56;
  const viewport = 320;
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - 2);
  const windowSize = Math.ceil(viewport / rowHeight) + 6;
  const visible = useMemo(() => files.slice(start, start + windowSize), [files, start, windowSize]);

  return (
    <div>
      <dl className="mb-3 grid gap-3 text-sm sm:grid-cols-4">
        <Count label="Count" value={String(files.length)} />
        <Count label="Overall progress" value={files.length === 0 ? "No files" : `${completed} of ${files.length} sent`} />
        <Count label="Completed" value={String(completed)} />
        <Count label="Failed" value={String(failed)} />
      </dl>
      <div className="h-2 border border-line bg-white">
        <div className="h-full bg-teal" style={{ width: files.length === 0 ? "0%" : `${(completed / files.length) * 100}%` }} />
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
                className="absolute inset-x-0 grid grid-cols-[minmax(0,1fr)_5.5rem_6.5rem_auto] items-center gap-3 border-b border-line px-4 text-sm"
                style={{ top: (start + index) * rowHeight, height: rowHeight }}
              >
                <span className="truncate text-navy" title={item.name}>
                  {item.name}
                  {item.error ? <span className="mt-0.5 block truncate text-xs text-danger">{item.error}</span> : null}
                </span>
                <span className="text-muted">{formatFileSize(item.file.size)}</span>
                <span className="text-muted">{item.error ? "Failed" : "Not sent"}</span>
                {item.error ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => onRetry(item.key)}>
                    Retry
                  </Button>
                ) : (
                  <span className="text-xs text-muted">0%</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Count({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-line bg-white px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 font-semibold text-navy">{value}</dd>
    </div>
  );
}

function SummaryItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="mt-1 break-all text-navy">{value}</dd>
    </div>
  );
}
