import { cookies } from "next/headers";
import Link from "next/link";
import { adminFromSession, isAdministrativeRole } from "@/server/auth/admin";
import { getPool } from "@/server/db/pool";
import { listDatasetShares } from "@/server/services/shares";
import { storageUsage } from "@/server/storage/quota";
import { missingStorageEnv, readObjectStoreConfig } from "@/server/storage/config";
import { verifyStorageConnectivity } from "@/server/storage/connectivity";

export const dynamic = "force-dynamic";

export default async function AdminStoragePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const cookieStore = await cookies();
  const admin = await adminFromSession(cookieStore.get("petlens_admin")?.value);
  if (!admin || !isAdministrativeRole(admin.role)) {
    return <main className="mx-auto max-w-xl px-6 py-16"><p>Administrator sign-in is required.</p></main>;
  }
  if (admin.mustChangePassword) {
    return <main className="mx-auto max-w-xl px-6 py-16"><p><a className="text-teal underline" href="/admin/password">Change the temporary administrator password</a> before opening storage.</p></main>;
  }
  const params = await searchParams;
  const probeStatus = typeof params.probe === "string" ? params.probe : "";
  const usage = await storageUsage();
  let provider = "unconfigured";
  try {
    provider = readObjectStoreConfig().provider;
  } catch {
    provider = "unconfigured";
  }
  const connectivity = await verifyStorageConnectivity();
  const csrf = cookieStore.get("petlens_csrf")?.value ?? "";
  const incomplete = await getPool().query(
    `SELECT id, status, planned_size, uploaded_bytes, last_error, updated_at
     FROM upload_sessions
     WHERE status IN ('reserved', 'uploading', 'failed', 'aborted')
     ORDER BY updated_at DESC LIMIT 50`,
  );
  const historical = await getPool().query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM storage_objects WHERE provider = 'gdrive'",
  );
  const shares = await listDatasetShares();
  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm"><Link className="text-teal underline" href="/admin">Administration</Link></p>
      <h1 className="mt-2 text-3xl font-semibold text-navy">Storage</h1>
      <p className="mt-3 text-sm">Provider {provider}. Missing production settings: {missingStorageEnv().join(", ") || "none"}.</p>
      {connectivity.status === "operational" ? (
        <p className="mt-2 text-sm">Bucket access check succeeded. Run the write, read, and delete test before treating storage as operational.</p>
      ) : connectivity.status === "local-development" ? (
        <p className="mt-2 text-sm">Development is using local disk. Production requires Cloudflare R2 and does not fall back to local storage.</p>
      ) : (
        <p className="mt-2 text-sm text-danger">
          Storage is not operational ({connectivity.status}). Production uploads stay blocked until R2 is configured and the bucket check succeeds. Local disk is not used as a production fallback.
        </p>
      )}
      <form className="mt-3" method="post" action="/api/admin/storage/probe">
        <input type="hidden" name="csrf" value={csrf} />
        <button className="border border-navy px-3 py-2 text-sm font-semibold text-navy" type="submit">Run storage connection test</button>
      </form>
      {probeStatus ? (
        <p className={`mt-2 text-sm ${params.ok === "1" ? "" : "text-danger"}`}>
          Connection test result: {probeStatus}. The test writes a disposable object under connectivity-tests/, reads it, verifies the content, and deletes it.
        </p>
      ) : null}
      <p className="mt-2 text-sm">Stored {usage.storedBytes} bytes. Reserved {usage.reservedBytes} bytes. Quota {usage.quotaBytes} bytes.</p>
      <p className="mt-2 text-sm">{usage.acceptingUploads ? "New uploads are accepted." : "Quota reached. Existing files remain downloadable."}</p>
      <p className="mt-2 text-sm">Historical Google Drive references still recorded: {historical.rows[0]?.count ?? 0}. Those files are not claimed as available in current storage.</p>
      <h2 className="mt-6 font-semibold text-navy">Institutional import</h2>
      <p className="mt-2 text-sm text-muted">Upload a ZIP package and JSON manifest. PetLens stores the files only after every SHA-256 checksum matches.</p>
      <form className="mt-3 space-y-3" method="post" action="/api/imports" encType="multipart/form-data">
        <label className="block text-sm">Organization<input className="mt-1 w-full border border-line px-3 py-2" name="organizationName" required /></label>
        <label className="block text-sm">Manifest JSON<textarea className="mt-1 w-full border border-line px-3 py-2" name="manifest" rows={5} required /></label>
        <label className="block text-sm">ZIP package<input className="mt-1 w-full border border-line px-3 py-2" name="archive" type="file" accept=".zip,application/zip" required /></label>
        <button className="border border-navy bg-navy px-3 py-2 text-sm text-white" type="submit">Import package</button>
      </form>
      <h2 className="mt-8 font-semibold text-navy">Share a dataset</h2>
      <p className="mt-2 text-sm text-muted">Grant an authorized researcher access to approved files. Sharing does not approve a submission.</p>
      <form className="mt-3 grid gap-2 md:grid-cols-2" method="post" action="/api/admin/shares">
        <input type="hidden" name="csrf" value={csrf} />
        <label className="block text-sm">Researcher email<input className="mt-1 w-full border border-line px-3 py-2" name="email" type="email" required /></label>
        <label className="block text-sm">Scope
          <select className="mt-1 w-full border border-line px-3 py-2" name="scopeType" defaultValue="submission">
            <option value="submission">One submission</option>
            <option value="dog">One dog</option>
            <option value="all_approved">All approved datasets</option>
          </select>
        </label>
        <label className="block text-sm md:col-span-2">Submission or dog ID<input className="mt-1 w-full border border-line px-3 py-2" name="scopeId" /></label>
        <button className="border border-navy px-3 py-2 text-sm font-semibold text-navy" type="submit">Share dataset</button>
      </form>
      <ul className="mt-4 space-y-2 text-sm">
        {shares.map((share) => (
          <li key={String(share.id)}>
            {String(share.email)} · {String(share.scope_type)} {String(share.scope_id ?? "")} · {share.revoked_at ? "revoked" : "active"}
            {!share.revoked_at ? (
              <form className="inline" method="post" action="/api/admin/shares">
                <input type="hidden" name="csrf" value={csrf} />
                <input type="hidden" name="intent" value="revoke" />
                <input type="hidden" name="shareId" value={String(share.id)} />
                <button className="ml-2 text-teal underline" type="submit">Revoke</button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
      <h2 className="mt-6 font-semibold text-navy">Incomplete uploads</h2>
      <ul className="mt-2 space-y-2 text-sm">
        {incomplete.rows.map((row) => (
          <li key={String(row.id)}>{String(row.id)} · {String(row.status)} · {String(row.uploaded_bytes)} / {String(row.planned_size)} · {String(row.last_error ?? "")}</li>
        ))}
      </ul>
    </main>
  );
}
