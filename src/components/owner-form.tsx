"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

const CATEGORIES = [
  { id: "walking_gait", label: "Walking / Gait Video", movement: ["Walking", "Trotting", "Not sure"] },
  { id: "running_movement", label: "Running / Movement Video", movement: ["Running", "Playing", "Other movement", "Not sure"] },
  { id: "mobility_observation", label: "Mobility Observation", movement: ["Walking", "Standing", "Rising", "Stairs", "Not sure"] },
  { id: "other_video", label: "Other Dog-Related Video", movement: ["Not applicable", "Not sure"] },
] as const;

type Draft = {
  submissionId: string;
  uploadToken: string;
};

export function OwnerForm() {
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]["id"] | "">("");
  const [message, setMessage] = useState("");
  const [reference, setReference] = useState("");
  const [progress, setProgress] = useState("");
  const [busy, setBusy] = useState(false);
  const selected = CATEGORIES.find((item) => item.id === category);
  const draftKey = useMemo(() => "petlens-owner-draft", []);

  async function submit(form: HTMLFormElement) {
    setMessage("");
    setBusy(true);
    try {
      const data = new FormData(form);
      const files = [...(form.querySelector<HTMLInputElement>('input[name="videos"]')?.files ?? [])];
      if (files.length === 0) throw new Error("Add at least one video.");
      const created = await fetch("/api/owner-submissions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fullName: data.get("fullName"),
          email: data.get("email"),
          dogName: data.get("dogName"),
          breed: data.get("breed"),
          age: data.get("age"),
          weight: data.get("weight"),
          category: data.get("category"),
          movement: data.get("movement"),
          surface: data.get("surface"),
          cameraAngle: data.get("cameraAngle"),
          recordedOn: data.get("recordedOn"),
          slowMotion: data.get("slowMotion"),
          observations: [data.get("documenting"), data.get("observations")].filter(Boolean).join("\n"),
        }),
      });
      const draft = (await created.json()) as { ok?: boolean; submissionId?: string; uploadToken?: string; message?: string };
      if (!created.ok || !draft.submissionId || !draft.uploadToken) throw new Error(draft.message || "The submission was not saved.");
      const saved: Draft = { submissionId: draft.submissionId, uploadToken: draft.uploadToken };
      localStorage.setItem(draftKey, JSON.stringify({ ...saved, email: data.get("email") }));
      for (const [index, file] of files.entries()) {
        setProgress(`Uploading video ${index + 1} of ${files.length}`);
        await uploadVideo(saved, file, (percent) => setProgress(`Uploading video ${index + 1} of ${files.length}: ${percent}%`));
      }
      const finished = await fetch("/api/owner-submissions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ intent: "finalize", submissionId: saved.submissionId, uploadToken: saved.uploadToken }),
      });
      const done = (await finished.json()) as { ok?: boolean; message?: string };
      if (!finished.ok) throw new Error(done.message || "The submission was not finished.");
      localStorage.removeItem(draftKey);
      setReference(saved.submissionId);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The submission was not saved.");
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  if (reference) {
    return (
      <main className="mx-auto max-w-xl px-6 py-16">
        <h1 className="text-2xl font-semibold text-navy">Submission received</h1>
        <p className="mt-3 text-sm">Reference {reference}</p>
        <p className="mt-2 text-sm text-muted">Keep this reference and the email you used. You can check status later. Other owners cannot see this submission.</p>
        <Link className="mt-6 inline-block text-sm text-teal underline" href={`/owner/status?submissionId=${encodeURIComponent(reference)}`}>
          Check submission status
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-xl px-6 py-12">
      <p className="text-sm font-semibold text-teal">Dog owner</p>
      <h1 className="mt-2 text-3xl font-semibold text-navy">Share a dog video</h1>
      <p className="mt-3 text-sm leading-6 text-muted">Choose the kind of video first. Only the questions for that choice are shown.</p>
      <p className="mt-2 text-sm"><Link className="text-teal underline" href="/owner/status">Already submitted? Check status</Link></p>
      <div className="mt-6 grid gap-2">
        {CATEGORIES.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`border px-4 py-3 text-left text-sm ${category === item.id ? "border-navy bg-navy text-white" : "border-line"}`}
            onClick={() => setCategory(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {selected ? (
        <form
          className="mt-6 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(event.currentTarget);
          }}
        >
          <input type="hidden" name="category" value={selected.id} />
          <Field name="fullName" label="Full name" required />
          <Field name="email" label="Email" type="email" required />
          <Field name="dogName" label="Dog's name" required />
          <Field name="breed" label="Breed" hint="Leave blank if not provided. Use Not sure if unknown." />
          <Field name="age" label="Age" />
          <Field name="weight" label="Approximate weight" />
          <label className="block text-sm text-navy">
            {selected.id === "walking_gait" ? "Walk or trot" : selected.id === "mobility_observation" ? "Type of movement" : "Movement"}
            <select className="mt-1 w-full border border-line px-3 py-2" name="movement" defaultValue="Not sure">
              {selected.movement.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          {selected.id === "walking_gait" || selected.id === "running_movement" ? (
            <>
              <Choice name="surface" label="Recording surface" options={["Grass", "Pavement", "Indoor", "Not sure", "Not applicable"]} />
              <Choice name="cameraAngle" label="Camera angle" options={["Side", "Front", "Rear", "Not sure"]} />
              <Choice name="visibility" label="Is the dog fully visible?" options={["Yes", "No", "Not sure"]} />
              <Field name="recordedOn" label="Recording date" type="date" />
              <Choice name="slowMotion" label="Slow motion" options={["Yes", "No", "Not sure"]} />
            </>
          ) : null}
          {selected.id === "mobility_observation" ? (
            <>
              <Field name="documenting" label="What is the video documenting?" />
              <Field name="recordedOn" label="Recording date" type="date" />
            </>
          ) : (
            <label className="block text-sm text-navy">
              {selected.id === "other_video" ? "What does the video contain?" : "Additional observations"}
              <textarea className="mt-1 w-full border border-line px-3 py-2" name="observations" rows={3} />
            </label>
          )}
          {selected.id === "mobility_observation" ? (
            <label className="block text-sm text-navy">
              Additional observations
              <textarea className="mt-1 w-full border border-line px-3 py-2" name="observations" rows={3} />
            </label>
          ) : null}
          <label className="block text-sm text-navy">
            Videos
            <input className="mt-1 w-full text-sm" name="videos" type="file" accept="video/*" multiple required />
          </label>
          <button className="border border-navy bg-navy px-4 py-2 text-sm font-semibold text-white" type="submit" disabled={busy}>
            {busy ? "Saving…" : "Submit videos"}
          </button>
          {progress ? <p className="text-sm text-muted">{progress}</p> : null}
          {message ? <p className="text-sm text-danger">{message}</p> : null}
        </form>
      ) : null}
    </main>
  );
}

async function uploadVideo(draft: Draft, file: File, onProgress: (percent: number) => void) {
  const started = await fetch("/api/uploads", {
    method: "POST",
    headers: { "content-type": "application/json", "x-petlens-upload-token": draft.uploadToken },
    body: JSON.stringify({
      submissionId: draft.submissionId,
      name: file.name,
      size: file.size,
      mime: file.type || "video/mp4",
      clientFileKey: crypto.randomUUID(),
    }),
  });
  const startBody = (await started.json()) as {
    ok?: boolean;
    uploadId?: string;
    uploadedBytes?: number;
    complete?: boolean;
    fileId?: string;
    message?: string;
    direct?: { parts: Array<{ partNumber: number; url: string; start: number; end: number }> } | null;
  };
  if (!started.ok || !startBody.uploadId) throw new Error(startBody.message || "The upload was not started.");
  if (startBody.complete && startBody.fileId) return;
  if (startBody.direct?.parts?.length) {
    const parts = [];
    for (const part of startBody.direct.parts) {
      const response = await fetch(part.url, { method: "PUT", body: file.slice(part.start, part.end) });
      if (!response.ok) throw new Error("Storage did not accept an upload part.");
      const etag = response.headers.get("etag");
      if (!etag) throw new Error("Storage did not confirm an upload part.");
      parts.push({ partNumber: part.partNumber, etag });
      onProgress(Math.round((part.end / file.size) * 100));
    }
    const completed = await fetch(`/api/uploads/${startBody.uploadId}/complete`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-petlens-upload-token": draft.uploadToken },
      body: JSON.stringify({ parts }),
    });
    if (!completed.ok) throw new Error("Storage did not finish the upload.");
    return;
  }
  let offset = Number(startBody.uploadedBytes) || 0;
  const chunk = 1024 * 1024;
  while (offset < file.size) {
    const end = Math.min(file.size, offset + chunk);
    const response = await fetch(`/api/uploads/${startBody.uploadId}`, {
      method: "PUT",
      headers: {
        "content-range": `bytes ${offset}-${end - 1}/${file.size}`,
        "x-petlens-upload-token": draft.uploadToken,
      },
      body: file.slice(offset, end),
    });
    const body = (await response.json()) as { ok?: boolean; uploadedBytes?: number; message?: string };
    if (!response.ok) throw new Error(body.message || "The upload chunk was not stored.");
    offset = Number(body.uploadedBytes) || end;
    onProgress(Math.round((offset / file.size) * 100));
  }
}

function Field({ name, label, type = "text", required = false, hint }: { name: string; label: string; type?: string; required?: boolean; hint?: string }) {
  return (
    <label className="block text-sm text-navy">
      {label}
      <input className="mt-1 w-full border border-line px-3 py-2" name={name} type={type} required={required} />
      {hint ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

function Choice({ name, label, options }: { name: string; label: string; options: string[] }) {
  return (
    <label className="block text-sm text-navy">
      {label}
      <select className="mt-1 w-full border border-line px-3 py-2" name={name} defaultValue="Not sure">
        {options.map((item) => <option key={item}>{item}</option>)}
      </select>
    </label>
  );
}
