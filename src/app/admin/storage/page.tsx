import { cookies } from "next/headers";
import Link from "next/link";
import { adminFromSession, isAdministrativeRole } from "@/server/auth/admin";
import { getPool } from "@/server/db/pool";
import { storageUsage } from "@/server/storage/quota";
import { missingStorageEnv, readObjectStoreConfig } from "@/server/storage/config";

export const dynamic = "force-dynamic";

export default async function AdminStoragePage() {
  const admin = await adminFromSession((await cookies()).get("petlens_admin")?.value);
  if (!admin || !isAdministrativeRole(admin.role)) {
    return <main className="mx-auto max-w-xl px-6 py-16"><p>Administrator sign-in is required.</p></main>;
  }
  const usage = await storageUsage();
  const config = readObjectStoreConfig();
  const incomplete = await getPool().query(
    `SELECT id, status, planned_size, uploaded_bytes, last_error, updated_at
     FROM upload_sessions
     WHERE status IN ('reserved', 'uploading', 'failed', 'aborted')
     ORDER BY updated_at DESC LIMIT 50`,
  );
  const historical = await getPool().query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM storage_objects WHERE provider = 'gdrive'",
  );
  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm"><Link className="text-teal underline" href="/admin">Administration</Link></p>
      <h1 className="mt-2 text-3xl font-semibold text-navy">Storage</h1>
      <p className="mt-3 text-sm">Provider {config.provider}. Missing production settings: {missingStorageEnv().join(", ") || "none"}.</p>
      <p className="mt-2 text-sm">Stored {usage.storedBytes} bytes. Reserved {usage.reservedBytes} bytes. Quota {usage.quotaBytes} bytes.</p>
      <p className="mt-2 text-sm">{usage.acceptingUploads ? "New uploads are accepted." : "Quota reached. Existing files remain downloadable."}</p>
      <p className="mt-2 text-sm">Historical Google Drive references still recorded: {historical.rows[0]?.count ?? 0}. Those files are not claimed as available in current storage.</p>
      <h2 className="mt-6 font-semibold text-navy">Incomplete uploads</h2>
      <ul className="mt-2 space-y-2 text-sm">
        {incomplete.rows.map((row) => (
          <li key={String(row.id)}>{String(row.id)} · {String(row.status)} · {String(row.uploaded_bytes)} / {String(row.planned_size)} · {String(row.last_error ?? "")}</li>
        ))}
      </ul>
    </main>
  );
}
