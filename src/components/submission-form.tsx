"use client";

import { useMemo, useState } from "react";
import { AlertCircle, FileText, FileVideo, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatFileSize } from "@/lib/files";
import { notesSchema } from "@/lib/notes";
import { documentFileError, videoFileError } from "@/lib/research-files";
import { researcherSchema, type Researcher } from "@/lib/researcher";
import { isSavedSubmission, type SubmitResponse } from "@/server/google/config";
import { cn } from "@/lib/utils";

type LocalFile = {
  key: string;
  file: File;
  error: string | null;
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
  const [notes, setNotes] = useState("");
  const [notesError, setNotesError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submissionId, setSubmissionId] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const videoFailures = videos.filter((item) => item.error).length;
  const documentFailures = documents.filter((item) => item.error).length;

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
      for (const item of videos) form.append("videos", item.file);
      for (const item of documents.filter((entry) => !entry.error)) form.append("documents", item.file);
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
            Upload your research videos and any supporting documents. You can submit hundreds of video files together.
          </p>
          <div className="mt-8 space-y-8">
            <DropZone
              id="videos"
              title="Research videos"
              detail="Drop MP4, MOV, AVI, or an optional ZIP. Many files at once."
              icon={<FileVideo size={18} aria-hidden="true" />}
              accept=".mp4,.mov,.avi,.zip,video/mp4,video/quicktime,video/x-msvideo,application/zip"
              multiple
              onFiles={(list) => setVideos((current) => addFiles(current, list, videoFileError))}
            />
            <FileQueue
              files={videos}
              empty="No videos selected."
              completed={0}
              failed={videoFailures}
              onRetry={(key) => setVideos((current) => current.filter((item) => item.key !== key))}
            />
            <DropZone
              id="documents"
              title="Supporting research documents"
              detail="Optional PDFs, papers, protocols, and study files."
              icon={<FileText size={18} aria-hidden="true" />}
              accept=".pdf,.doc,.docx,.txt,.csv,.xls,.xlsx,.ppt,.pptx"
              multiple
              onFiles={(list) => setDocuments((current) => addFiles(current, list, documentFileError))}
            />
            <FileQueue
              files={documents}
              empty="No documents selected."
              completed={0}
              failed={documentFailures}
              onRetry={(key) => setDocuments((current) => current.filter((item) => item.key !== key))}
            />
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
              <Button type="button" onClick={submit} disabled={pending}>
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
  onFiles,
}: {
  id: string;
  title: string;
  detail: string;
  icon: React.ReactNode;
  accept: string;
  multiple: boolean;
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
          onChange={(event) => {
            onFiles(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
        <Button asChild variant="outline">
          <label htmlFor={id}>
            <Upload size={15} aria-hidden="true" />
            Select files
          </label>
        </Button>
      </div>
    </div>
  );
}

function addFiles(current: LocalFile[], incoming: File[], validate: (name: string, size: number) => string | null) {
  const next = [...current];
  for (const file of incoming) {
    next.push({
      key: `${file.name}-${file.size}-${file.lastModified}-${next.length}`,
      file,
      error: validate(file.name, file.size),
    });
  }
  return next;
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
                <span className="truncate text-navy" title={item.file.name}>
                  {item.file.name}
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
