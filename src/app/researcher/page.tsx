import { cookies } from "next/headers";
import Link from "next/link";
import { SubmissionForm } from "@/components/submission-form";
import { readUploadLimits } from "@/lib/limits";
import { portalAccountFromSession } from "@/server/auth/portal";
import { getPool } from "@/server/db/pool";

export const dynamic = "force-dynamic";

export default async function ResearcherPage() {
  const portal = await portalAccountFromSession((await cookies()).get("petlens_portal")?.value);
  const stats = portal
    ? await getPool().query<{ submissions: string; videos: string; approved: string }>(
        `SELECT
           COUNT(*)::text AS submissions,
           COALESCE(SUM((SELECT COUNT(*) FROM videos v WHERE v.submission_id = s.id AND v.deleted_at IS NULL)), 0)::text AS videos,
           COUNT(*) FILTER (WHERE s.collection_code = 'approved')::text AS approved
         FROM submissions s
         JOIN researchers r ON r.id = s.researcher_id
         WHERE lower(r.email::text) = $1`,
        [portal.email.toLowerCase()],
      )
    : null;
  return (
    <div>
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 pt-8">
        <div>
          <p className="text-sm font-semibold text-teal">Researcher / Organization</p>
          {portal ? (
            <p className="text-sm text-muted">
              Signed in as {portal.fullName}. {stats?.rows[0]?.submissions ?? 0} submissions, {stats?.rows[0]?.videos ?? 0} videos, {stats?.rows[0]?.approved ?? 0} approved.
            </p>
          ) : (
            <p className="text-sm text-muted">You can submit without an account. Sign in to browse your files in the Data Center.</p>
          )}
        </div>
        <div className="flex gap-3 text-sm">
          <Link className="text-teal underline" href="/data-center">Data Center</Link>
          <Link className="text-teal underline" href="/researcher/account">Account</Link>
        </div>
      </div>
      <SubmissionForm uploadConcurrency={readUploadLimits().uploadBatchSize} />
    </div>
  );
}
