import { cookies } from "next/headers";
import { adminFromSession, roleAllows } from "@/server/auth/admin";
import { getPool } from "@/server/db/pool";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const cookieStore = await cookies();
  const admin = await adminFromSession(cookieStore.get("petlens_admin")?.value);
  if (!admin) {
    return (
      <main className="mx-auto max-w-xl px-6 py-16">
        <h1 className="text-2xl font-semibold text-navy">PetLens review</h1>
        <p className="mt-3 text-sm text-muted">Sign in with a Google account that is on the PetLens allowlist.</p>
        {process.env.PETLENS_ADMIN_DEV_LOGIN === "1" && process.env.PETLENS_ENV !== "production" ? (
          <p className="mt-3 text-sm text-muted">Development sign-in is enabled for this process.</p>
        ) : null}
      </main>
    );
  }
  const submissions = await getPool().query("SELECT public_id, intake_status, video_count FROM v_submission_summary ORDER BY id DESC LIMIT 50");
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-2xl font-semibold text-navy">Submissions</h1>
      <p className="mt-2 text-sm text-muted">Role {admin.role}. Reviews are recorded and are never applied automatically.</p>
      <ul className="mt-6 space-y-2 text-sm">
        {submissions.rows.map((row) => (
          <li key={String(row.public_id)} className="border border-line px-3 py-2">
            {String(row.public_id)} · {String(row.intake_status)} · {String(row.video_count)} videos
          </li>
        ))}
      </ul>
      {roleAllows(admin.role, "review") ? <p className="mt-6 text-sm text-muted">Review decisions are posted to /api/admin/reviews.</p> : null}
    </main>
  );
}
