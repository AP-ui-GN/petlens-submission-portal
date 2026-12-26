"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

export function OwnerStatusForm() {
  const params = useSearchParams();
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<{ public_id: string; intake_status: string; owner_category: string | null; video_count: string } | null>(null);

  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    const data = new FormData(event.currentTarget);
    const submissionId = String(data.get("submissionId") ?? "");
    const email = String(data.get("email") ?? "");
    const response = await fetch(`/api/owner-submissions?submissionId=${encodeURIComponent(submissionId)}&email=${encodeURIComponent(email)}`);
    const body = (await response.json()) as { ok?: boolean; submission?: typeof status; message?: string };
    if (!response.ok || !body.submission) {
      setStatus(null);
      setMessage(body.message || "No matching owner submission was found.");
      return;
    }
    setStatus(body.submission);
  }

  return (
    <main className="mx-auto max-w-xl px-6 py-12">
      <h1 className="text-2xl font-semibold text-navy">Owner submission status</h1>
      <p className="mt-2 text-sm text-muted">Enter the reference and the email used for the submission. Other records stay private.</p>
      <form className="mt-6 space-y-3" onSubmit={(event) => void lookup(event)}>
        <label className="block text-sm text-navy">
          Reference
          <input className="mt-1 w-full border border-line px-3 py-2" name="submissionId" defaultValue={params.get("submissionId") ?? ""} required />
        </label>
        <label className="block text-sm text-navy">
          Email
          <input className="mt-1 w-full border border-line px-3 py-2" name="email" type="email" required />
        </label>
        <button className="border border-navy bg-navy px-4 py-2 text-sm font-semibold text-white" type="submit">Check status</button>
      </form>
      {status ? (
        <p className="mt-6 text-sm">
          {status.public_id} is {status.intake_status}. {status.video_count} video{status.video_count === "1" ? "" : "s"} recorded.
        </p>
      ) : null}
      {message ? <p className="mt-4 text-sm text-danger">{message}</p> : null}
      <Link className="mt-6 inline-block text-sm text-teal underline" href="/owner">Back to owner submission</Link>
    </main>
  );
}
