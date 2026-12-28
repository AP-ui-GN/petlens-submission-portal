import { cookies } from "next/headers";
import { adminFromEnrollmentSession, adminFromSession, isAdministrativeRole, roleAllows } from "@/server/auth/admin";
import { mfaChallengeUser } from "@/server/auth/mfa";
import { recordingGaps } from "@/server/services/quality";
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
    const challenge = await mfaChallengeUser(cookieStore.get("petlens_admin_mfa")?.value);
    if (challenge) {
      return (
        <main className="mx-auto max-w-xl px-6 py-16">
          <p>Authenticator verification is required.</p>
          <p className="mt-3 text-sm"><a className="text-teal underline" href="/admin/mfa">Enter authenticator code</a></p>
        </main>
      );
    }
    const enrollment = await adminFromEnrollmentSession(cookieStore.get("petlens_admin")?.value);
    if (enrollment?.mustChangePassword) {
      return (
        <main className="mx-auto max-w-xl px-6 py-16">
          <p>Change the temporary administrator password before continuing.</p>
          <p className="mt-3 text-sm"><a className="text-teal underline" href="/admin/password">Change password</a></p>
        </main>
      );
    }
    if (enrollment) {
      return (
        <main className="mx-auto max-w-xl px-6 py-16">
          <p>Authenticator enrollment is required before administration continues.</p>
          <p className="mt-3 text-sm"><a className="text-teal underline" href="/admin/mfa">Enroll authenticator</a></p>
        </main>
      );
    }
  }
  if (admin?.mustChangePassword) {
    return (
      <main className="mx-auto max-w-xl px-6 py-16">
        <p>Change the temporary administrator password before continuing.</p>
        <p className="mt-3 text-sm"><a className="text-teal underline" href="/admin/password">Change password</a></p>
      </main>
    );
  }
  if (admin && !isAdministrativeRole(admin.role)) {
    return (
      <main className="mx-auto max-w-xl px-6 py-16">
        <h1 className="text-2xl font-semibold text-navy">PetLens review</h1>
        <p className="mt-3 text-sm leading-6 text-muted">
          This account cannot open submission records. Dataset access uses the authorized dataset API.
        </p>
      </main>
    );
  }
  if (!admin) {
    const dev = process.env.PETLENS_ADMIN_DEV_LOGIN === "1" && process.env.PETLENS_ENV !== "production";
    return (
      <main className="mx-auto max-w-xl px-6 py-16">
        <h1 className="text-2xl font-semibold text-navy">PetLens review</h1>
        <p className="mt-3 text-sm leading-6 text-muted">
          Sign in with a PetLens administrator account. This page does not approve submissions by itself.
        </p>
        <form className="mt-6 space-y-3" method="post" action="/api/admin/session">
          <label className="block text-sm text-navy">
            Email
            <input className="mt-1 w-full border border-line px-3 py-2" name="email" type="email" required />
          </label>
          {dev ? null : (
            <label className="block text-sm text-navy">
              Password
              <input className="mt-1 w-full border border-line px-3 py-2" name="password" type="password" required />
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
  const before = one(params.before);
  const page = await searchSubmissions({ q, status, organization, from, to, before });
  const rows = page.rows;
  const detail = selected ? await submissionDetail(selected) : null;
  const csrf = cookieStore.get("petlens_csrf")?.value ?? "";
  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-navy">Submissions</h1>
          <p className="mt-2 text-sm text-muted">Role {admin.role}. Approval stays a manual decision.</p>
          <p className="mt-2 text-sm">
            <a className="text-teal underline" href="/admin/ai">AI review</a>
            {" · "}
            <a className="text-teal underline" href="/admin/storage">Storage</a>
            {" · "}
            <a className="text-teal underline" href="/data-center">Data Center</a>
          </p>
        </div>
        <form method="post" action="/api/admin/session/logout">
          <input type="hidden" name="csrf" value={csrf} />
          <button className="border border-line px-3 py-2 text-sm text-navy" type="submit">
            Sign out
          </button>
        </form>
      </div>
      <form className="mt-6 grid gap-3 sm:grid-cols-3" method="get">
        <input className="border border-line px-3 py-2 text-sm" name="q" defaultValue={q} placeholder="Submission, dog, video, document, name, or email" />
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
      {page.next ? (
        <p className="mt-3 text-sm">
          <a className="text-navy underline" href={`/admin?${adminQuery({ q, status, organization, from, to, before: page.next })}`}>
            Older submissions
          </a>
        </p>
      ) : null}
      {roleAllows(admin.role, "export") ? (
        <p className="mt-4 text-sm">
          <a className="text-navy underline" href="/api/admin/exports?format=csv&approved=1">
            Export approved video metadata CSV
          </a>
          {" · "}
          <a className="text-navy underline" href="/api/admin/exports?format=json&approved=1">
            Approved JSON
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
          <p className="mt-2">Permission catalog {Number(detail.submission.configured_permissions ?? 0) > 0 ? "configured" : "not configured"}. A blank permission on a video is not a grant.</p>
          <p className="mt-2 whitespace-pre-wrap">{String(detail.submission.notes ?? "")}</p>
          <h3 className="mt-4 font-semibold text-navy">Additional researchers</h3>
          {detail.contributors.length === 0 ? <p className="mt-2 text-muted">None recorded.</p> : (
            <ul>
              {detail.contributors.map((contributor) => (
                <li key={`${String(contributor.role)}-${String(contributor.full_name)}`} className="mt-2">
                  {String(contributor.full_name)} · {String(contributor.role).replaceAll("_", " ")} · {String(contributor.email ?? "email not provided")}
                </li>
              ))}
            </ul>
          )}
          <h3 className="mt-4 font-semibold text-navy">Dogs</h3>
          <ul>
            {detail.dogs.map((dog) => (
              <li key={String(dog.entry_id)} className="mt-2">
                {String(dog.public_id)} · {String(dog.researcher_label ?? "unlabeled")} · breed {fieldText(dog.breed_reported_status, dog.breed_reported)} · age {fieldText(dog.age_months_status, dog.age_months)} · weight {fieldText(dog.weight_kg_status, dog.weight_kg)} · notes {String(dog.notes ?? "not provided")} · claimed {String(dog.claimed_dog_public_id ?? "none")}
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
            {detail.videos.map((video) => {
              const gaps = videoGaps(video);
              return (
              <li key={String(video.public_id)} className="mt-2">
                {String(video.public_id)} · {String(video.stored_name ?? video.original_filename ?? "")} · dog {String(video.dog_public_id ?? "none")} · review {String(video.review_status)} · files {String(video.organization_status ?? "not_requested")} · technical {String(video.technical_status ?? "not started")}
                <span className="mt-1 block text-muted">
                  date {fieldText(video.recorded_on_status, video.recorded_on)} · surface {fieldText(video.surface_status, video.surface_code)} · angle {fieldText(video.camera_angle_status, video.camera_angle_code)} · gait {fieldText(video.gait_type_status, video.gait_type_code)} · slow motion {fieldText(video.is_slow_motion_status, video.is_slow_motion)} · direction {fieldText(video.movement_direction_status, video.movement_direction_code)} · limbs {fieldText(video.visible_limbs_status, video.visible_limbs)} · whole dog {fieldText(video.whole_dog_visible_status, video.whole_dog_visible)} · position {fieldText(video.camera_position_status, video.camera_position_code)} · quality {fieldText(video.video_quality_status, video.video_quality_code)} · lighting {fieldText(video.lighting_status, video.lighting_code)} · device {fieldText(video.recording_device_status, video.recording_device)}
                </span>
                {roleAllows(admin.role, "review") ? (
                  <form className="mt-1" method="post" action="/api/admin/records">
                    <input type="hidden" name="csrf" value={csrf} />
                    <input type="hidden" name="kind" value="video" />
                    <input type="hidden" name="publicId" value={String(video.public_id)} />
                    <input type="hidden" name="submission" value={String(detail.submission.public_id)} />
                    <button className="border border-line px-2 py-1" type="submit">Remove from inventory</button>
                  </form>
                ) : null}
                {gaps.missing.length > 0 ? ` · missing ${gaps.missing.join(", ")}` : ""}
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
              );
            })}
          </ul>
          <h3 className="mt-4 font-semibold text-navy">Documents and archives</h3>
          <ul>
            {detail.documents.map((document) => (
              <li key={String(document.public_id)}>
                {String(document.public_id)} · {String(document.original_filename ?? "")}
                {roleAllows(admin.role, "review") ? (
                  <form className="mt-1" method="post" action="/api/admin/records">
                    <input type="hidden" name="csrf" value={csrf} />
                    <input type="hidden" name="kind" value="document" />
                    <input type="hidden" name="publicId" value={String(document.public_id)} />
                    <input type="hidden" name="submission" value={String(detail.submission.public_id)} />
                    <button className="border border-line px-2 py-1" type="submit">Remove from inventory</button>
                  </form>
                ) : null}
              </li>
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
          <SyncAttempts submissionPublicId={String(detail.submission.public_id)} />
        </section>
      ) : null}
    </main>
  );
}

function adminQuery(values: Record<string, string | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value) params.set(key, value);
  }
  return params.toString();
}

function videoGaps(video: Record<string, unknown>) {
  return recordingGaps({
    storageStatus: video.storage_status == null ? null : String(video.storage_status),
    dogId: video.dog_public_id == null ? null : String(video.dog_public_id),
    reviewStatus: String(video.review_status),
    organizationStatus: String(video.organization_status ?? "not_requested"),
    recordedOnStatus: String(video.recorded_on_status ?? "not_provided"),
    surfaceStatus: String(video.surface_status ?? "not_provided"),
    cameraAngleStatus: String(video.camera_angle_status ?? "not_provided"),
    gaitStatus: String(video.gait_type_status ?? "not_provided"),
    slowMotionStatus: String(video.is_slow_motion_status ?? "not_provided"),
    permissionStatus: String(video.usage_permission_status ?? "not_provided"),
    movementDirectionStatus: String(video.movement_direction_status ?? "not_provided"),
    visibleLimbsStatus: String(video.visible_limbs_status ?? "not_provided"),
    wholeDogVisibleStatus: String(video.whole_dog_visible_status ?? "not_provided"),
    cameraPositionStatus: String(video.camera_position_status ?? "not_provided"),
    videoQualityStatus: String(video.video_quality_status ?? "not_provided"),
    lightingStatus: String(video.lighting_status ?? "not_provided"),
    recordingDeviceStatus: String(video.recording_device_status ?? "not_provided"),
  });
}

async function FailedJobs({ csrf, submission }: { csrf: string; submission: string }) {
  const jobs = await getPool().query<{ id: string; kind: string; status: string; last_error: string | null; attempts: number; max_attempts: number; payload: Record<string, unknown> }>(
    "SELECT id::text, kind, status, last_error, attempts, max_attempts, payload FROM jobs WHERE status IN ('failed', 'queued', 'running') ORDER BY id DESC",
  );
  const { submissionPublicIdForJob } = await import("@/server/jobs/submission");
  const visible = [];
  for (const job of jobs.rows) {
    const owner = await submissionPublicIdForJob(job.kind, job.payload ?? {});
    if (owner === submission) visible.push(job);
    if (visible.length >= 50) break;
  }
  if (visible.length === 0) return null;
  return (
    <div className="mt-4">
      <h3 className="font-semibold text-navy">Background jobs</h3>
      <ul>
        {visible.map((job) => (
          <li key={job.id} className="mt-2">
            {submission} · {job.kind} · {job.status} · attempt {job.attempts}/{job.max_attempts} · {job.last_error ?? ""}
            {job.status === "failed" ? (
              <form className="mt-1" method="post" action="/api/admin/jobs">
                <input type="hidden" name="csrf" value={csrf} />
                <input type="hidden" name="id" value={job.id} />
                <input type="hidden" name="submission" value={submission} />
                <button className="border border-line px-2 py-1" type="submit">
                  Retry job
                </button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

async function SyncAttempts({ submissionPublicId }: { submissionPublicId: string }) {
  const attempts = await getPool().query<{ status: string; detail: string | null; created_at: Date }>(
    `SELECT a.status, a.detail, a.created_at
     FROM sheet_sync_attempts a
     JOIN submissions s ON s.id = a.submission_id
     WHERE s.public_id = $1
     ORDER BY a.id DESC
     LIMIT 10`,
    [submissionPublicId],
  );
  const state = await getPool().query<{ tab: string; status: string; last_error: string | null }>(
    `SELECT tab, status, last_error FROM sheet_sync_state
     WHERE entity_type = 'submission' AND entity_id = (SELECT id FROM submissions WHERE public_id = $1)`,
    [submissionPublicId],
  );
  return (
    <div className="mt-4">
      <h3 className="font-semibold text-navy">Sheet sync</h3>
      <ul>
        {state.rows.map((row) => (
          <li key={row.tab}>{row.tab} · {row.status} · {row.last_error ?? ""}</li>
        ))}
      </ul>
      {attempts.rows.length > 0 ? (
        <ul className="mt-2">
          {attempts.rows.map((row, index) => (
            <li key={`${row.created_at.toISOString()}-${index}`}>{row.status} · {row.detail ?? ""}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function one(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function fieldText(status: unknown, value: unknown) {
  const state = String(status ?? "not_provided");
  if (state !== "provided") return state.replaceAll("_", " ");
  if (value == null || value === "") return "provided";
  return String(value);
}
