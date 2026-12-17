import { cookies } from "next/headers";
import { adminFromSession, roleAllows } from "@/server/auth/admin";
import { getPool } from "@/server/db/pool";
import { searchSubmissions, submissionDetail } from "@/server/services/admin-queries";

export const dynamic = "force-dynamic";

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const cookieStore = await cookies();
  const admin = await adminFromSession(cookieStore.get("petlens_admin")?.value);
  if (!admin) {
    const dev = process.env.PETLENS_ADMIN_DEV_LOGIN === "1" && process.env.PETLENS_ENV !== "production";
    return (
      <main className="mx-auto max-w-xl px-6 py-16">
        <h1 className="text-2xl font-semibold text-navy">PetLens review</h1>
        <p className="mt-3 text-sm leading-6 text-muted">
          Sign in with a Google account that is on the PetLens allowlist. This page does not approve submissions by itself.
        </p>
        <form className="mt-6 space-y-3" method="post" action="/api/admin/session">
          <label className="block text-sm text-navy">
            Email
            <input className="mt-1 w-full border border-line px-3 py-2" name="email" type="email" required />
          </label>
          {dev ? null : (
            <label className="block text-sm text-navy">
              Google ID token
              <input className="mt-1 w-full border border-line px-3 py-2" name="idToken" required />
            </label>
          )}
          <button className="border border-navy bg-navy px-4 py-2 text-sm font-semibold text-white" type="submit">
            Sign in
          </button>
        </form>
      </main>
    );
  }
  const q = one(params.q);
  const status = one(params.status);
  const organization = one(params.organization);
  const from = one(params.from);
  const to = one(params.to);
  const selected = one(params.submission);
  const rows = await searchSubmissions({ q, status, organization, from, to });
  const detail = selected ? await submissionDetail(selected) : null;
  const csrf = cookieStore.get("petlens_csrf")?.value ?? "";
  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-navy">Submissions</h1>
          <p className="mt-2 text-sm text-muted">Role {admin.role}. Approval stays a manual decision.</p>
        </div>
        <form method="post" action="/api/admin/session/logout">
          <input type="hidden" name="csrf" value={csrf} />
          <button className="border border-line px-3 py-2 text-sm text-navy" type="submit">
            Sign out
          </button>
        </form>
      </div>
      <form className="mt-6 grid gap-3 sm:grid-cols-3" method="get">
        <input className="border border-line px-3 py-2 text-sm" name="q" defaultValue={q} placeholder="ID, name, or email" />
        <input className="border border-line px-3 py-2 text-sm" name="status" defaultValue={status} placeholder="Status" />
        <input className="border border-line px-3 py-2 text-sm" name="organization" defaultValue={organization} placeholder="Organization" />
        <input className="border border-line px-3 py-2 text-sm" name="from" defaultValue={from} type="date" />
        <input className="border border-line px-3 py-2 text-sm" name="to" defaultValue={to} type="date" />
        <button className="border border-navy px-3 py-2 text-sm font-semibold text-navy" type="submit">
          Search
        </button>
      </form>
      <ul className="mt-6 space-y-2 text-sm">
        {rows.map((row) => (
          <li key={String(row.public_id)} className="border border-line px-3 py-2">
            <a className="font-semibold text-navy" href={`/admin?submission=${encodeURIComponent(String(row.public_id))}`}>
              {String(row.public_id)}
            </a>
            <span className="text-muted">
              {" "}
              · {String(row.intake_status)} · {String(row.full_name)} · {String(row.organization)} · {String(row.video_count)} videos
            </span>
          </li>
        ))}
      </ul>
      {roleAllows(admin.role, "export") ? (
        <p className="mt-4 text-sm">
          <a className="text-navy underline" href="/api/admin/exports?format=csv">
            Export video metadata CSV
          </a>
          {" · "}
          <a className="text-navy underline" href="/api/admin/exports?format=json">
            JSON
          </a>
        </p>
      ) : null}
      {detail ? (
        <section className="mt-8 border border-line p-4 text-sm">
          <h2 className="text-lg font-semibold text-navy">{String(detail.submission.public_id)}</h2>
          <p className="mt-2 text-muted">
            {String(detail.submission.full_name)} · {String(detail.submission.email)} · {String(detail.submission.organization)}
          </p>
          <p className="mt-2">Consent {String(detail.submission.version_label ?? "missing")} at {String(detail.submission.accepted_at ?? "not recorded")}</p>
          <p className="mt-2 whitespace-pre-wrap">{String(detail.submission.notes ?? "")}</p>
          <h3 className="mt-4 font-semibold text-navy">Dogs</h3>
          <ul>
            {detail.dogs.map((dog) => (
              <li key={String(dog.entry_id)} className="mt-2">
                {String(dog.public_id)} · {String(dog.researcher_label ?? "unlabeled")} · claimed {String(dog.claimed_dog_public_id ?? "none")}
                {dog.pending_candidates ? ` · pending ${String(dog.pending_candidates)}` : ""}
                {roleAllows(admin.role, "link") ? (
                  <form className="mt-1 flex flex-wrap gap-2" method="post" action="/api/admin/dogs">
                    <input type="hidden" name="csrf" value={csrf} />
                    <input type="hidden" name="entryId" value={String(dog.entry_id)} />
                    <input type="hidden" name="submission" value={String(detail.submission.public_id)} />
                    <input className="border border-line px-2 py-1" name="candidateDogPublicId" placeholder="Existing DOG id" />
                    <button className="border border-line px-2 py-1" name="action" value="link" type="submit">
                      Confirm link
                    </button>
                    <button className="border border-line px-2 py-1" name="action" value="undo" type="submit">
                      Undo link
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
          <h3 className="mt-4 font-semibold text-navy">Videos</h3>
          <ul>
            {detail.videos.map((video) => (
              <li key={String(video.public_id)} className="mt-2">
                {String(video.public_id)} · {String(video.original_filename ?? "")} · review {String(video.review_status)} · files {String(video.organization_status ?? "not_requested")} · {String(video.storage_status ?? "missing")}
                {roleAllows(admin.role, "review") ? (
                  <form className="mt-1 flex flex-wrap gap-2" method="post" action="/api/admin/reviews">
                    <input type="hidden" name="csrf" value={csrf} />
                    <input type="hidden" name="videoId" value={String(video.public_id)} />
                    <input type="hidden" name="submission" value={String(detail.submission.public_id)} />
                    <input className="border border-line px-2 py-1" name="reason" required placeholder="Reason for this decision" />
                    <button className="border border-line px-2 py-1" name="decision" value="approved" type="submit">
                      Approve
                    </button>
                    <button className="border border-line px-2 py-1" name="decision" value="rejected" type="submit">
                      Reject
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
          <h3 className="mt-4 font-semibold text-navy">Documents and archives</h3>
          <ul>
            {detail.documents.map((document) => (
              <li key={String(document.public_id)}>{String(document.public_id)} · {String(document.original_filename ?? "")}</li>
            ))}
            {detail.archives.map((archive) => (
              <li key={String(archive.id)}>Archive {String(archive.id)} · {String(archive.original_filename ?? "")} · {String(archive.status)}</li>
            ))}
          </ul>
          <h3 className="mt-4 font-semibold text-navy">Uploads and sheet sync</h3>
          <ul>
            {detail.uploads.map((upload) => (
              <li key={String(upload.id)}>
                {String(upload.original_filename)} · {String(upload.status)} · {String(upload.uploaded_bytes)}/{String(upload.planned_size)} · {String(upload.last_error ?? "")}
              </li>
            ))}
            {detail.sync.map((row) => (
              <li key={String(row.tab)}>{String(row.tab)} · {String(row.status)} · {String(row.last_error ?? "")}</li>
            ))}
          </ul>
          {roleAllows(admin.role, "review") ? <FailedJobs csrf={csrf} submission={String(detail.submission.public_id)} /> : null}
        </section>
      ) : null}
    </main>
  );
}

async function FailedJobs({ csrf, submission }: { csrf: string; submission: string }) {
  const jobs = await getPool().query<{ id: string; kind: string; last_error: string | null }>(
    "SELECT id::text, kind, last_error FROM jobs WHERE status = 'failed' ORDER BY id DESC LIMIT 20",
  );
  if (jobs.rows.length === 0) return null;
  return (
    <div className="mt-4">
      <h3 className="font-semibold text-navy">Failed jobs</h3>
      <ul>
        {jobs.rows.map((job) => (
          <li key={job.id} className="mt-2">
            {job.kind} · {job.last_error ?? ""}
            <form className="mt-1" method="post" action="/api/admin/jobs">
              <input type="hidden" name="csrf" value={csrf} />
              <input type="hidden" name="id" value={job.id} />
              <input type="hidden" name="submission" value={submission} />
              <button className="border border-line px-2 py-1" type="submit">
                Retry job
              </button>
            </form>
          </li>
        ))}
      </ul>
    </div>
  );
}

function one(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}
