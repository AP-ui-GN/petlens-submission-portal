import { cookies } from "next/headers";
import Link from "next/link";
import { adminFromSession, isAdministrativeRole } from "@/server/auth/admin";
import { getPool } from "@/server/db/pool";
import { storageUsage } from "@/server/storage/quota";

export const dynamic = "force-dynamic";

export default async function AdminAiPage() {
  const admin = await adminFromSession((await cookies()).get("petlens_admin")?.value);
  if (!admin || !isAdministrativeRole(admin.role)) {
    return <main className="mx-auto max-w-xl px-6 py-16"><p>Administrator sign-in is required.</p></main>;
  }
  const settings = await getPool().query("SELECT * FROM ai_model_settings WHERE id = 1");
  const jobs = await getPool().query(
    `SELECT status, COUNT(*)::int AS count FROM jobs WHERE kind = 'video.analyze' GROUP BY status ORDER BY status`,
  );
  const queue = await getPool().query(
    `SELECT v.public_id, a.camera_angle, a.gait, a.confidence_band, a.overall_confidence, a.status, r.review_status
     FROM video_ai_analyses a
     JOIN videos v ON v.id = a.video_id
     LEFT JOIN video_classification_reviews r ON r.video_id = v.id
     WHERE a.id IN (SELECT MAX(id) FROM video_ai_analyses GROUP BY video_id)
     ORDER BY a.id DESC LIMIT 50`,
  );
  const usage = await storageUsage();
  const row = settings.rows[0];
  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm"><Link className="text-teal underline" href="/admin">Administration</Link></p>
      <h1 className="mt-2 text-3xl font-semibold text-navy">AI classification</h1>
      <p className="mt-2 text-sm text-muted">AI suggestions never approve a submission or grant dataset access.</p>
      <p className="mt-4 text-sm">Model {String(row?.model_id)} {String(row?.model_version)}. Enabled: {row?.enabled ? "yes" : "no"}. High threshold {String(row?.high_confidence)}, medium {String(row?.medium_confidence)}.</p>
      <p className="mt-2 text-sm">Storage {usage.storedBytes} / {usage.quotaBytes} bytes.</p>
      <h2 className="mt-6 font-semibold text-navy">Analysis jobs</h2>
      <ul className="mt-2 text-sm">
        {jobs.rows.map((job) => <li key={String(job.status)}>{String(job.status)}: {String(job.count)}</li>)}
      </ul>
      <h2 className="mt-6 font-semibold text-navy">Latest classifications</h2>
      <ul className="mt-2 space-y-2 text-sm">
        {queue.rows.map((item) => (
          <li key={String(item.public_id)}>
            <Link className="text-teal underline" href={`/data-center/videos/${item.public_id}`}>{String(item.public_id)}</Link>
            {" "}{String(item.camera_angle ?? "unknown")} · {String(item.gait ?? "unknown")} · {String(item.confidence_band ?? item.status)} · review {String(item.review_status ?? "pending")}
          </li>
        ))}
      </ul>
    </main>
  );
}
