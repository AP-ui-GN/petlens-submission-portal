import { cookies } from "next/headers";
import Link from "next/link";
import { dataCenterScopeFromCookies } from "@/server/services/data-center-access";
import { listCollections, listDataCenterFiles } from "@/server/services/data-center";
import { storageUsage } from "@/server/storage/quota";

export const dynamic = "force-dynamic";

export default async function DataCenterPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const cookieStore = await cookies();
  const scope = await dataCenterScopeFromCookies(cookieStore);
  if (!scope) {
    return (
      <main className="mx-auto max-w-xl px-6 py-16">
        <h1 className="text-2xl font-semibold text-navy">PetLens Data Center</h1>
        <p className="mt-3 text-sm leading-6 text-muted">Sign in to browse the datasets you are allowed to see.</p>
        <form className="mt-6 space-y-3" method="post" action="/api/portal/session">
          <input type="hidden" name="intent" value="login" />
          <label className="block text-sm text-navy">Email<input className="mt-1 w-full border border-line px-3 py-2" name="email" type="email" required /></label>
          <label className="block text-sm text-navy">Password<input className="mt-1 w-full border border-line px-3 py-2" name="password" type="password" required /></label>
          <button className="border border-navy bg-navy px-4 py-2 text-sm font-semibold text-white" type="submit">Sign in</button>
        </form>
        <div className="mt-4 flex gap-4 text-sm">
          <Link className="text-teal underline" href="/researcher">Researcher portal</Link>
          <Link className="text-teal underline" href="/admin">Admin sign-in</Link>
        </div>
      </main>
    );
  }
  const bulkId = text(params.bulk);
  const collection = text(params.collection);
  const q = text(params.q);
  const cameraAngle = text(params.cameraAngle);
  const gait = text(params.gait);
  const breed = text(params.breed);
  const status = text(params.status);
  const dog = text(params.dog);
  const collections = await listCollections();
  const files = await listDataCenterFiles({
    collection: collection || undefined,
    q: q || undefined,
    cameraAngle: cameraAngle || undefined,
    gait: gait || undefined,
    breed: breed || undefined,
    status: status || undefined,
    dog: dog || undefined,
    scope,
  });
  const usage = await storageUsage();
  const current = collections.find((item) => item.code === collection);
  const exportQuery = new URLSearchParams();
  if (collection) exportQuery.set("collection", collection);
  if (q) exportQuery.set("q", q);
  if (cameraAngle) exportQuery.set("cameraAngle", cameraAngle);
  if (gait) exportQuery.set("gait", gait);
  if (breed) exportQuery.set("breed", breed);
  if (status) exportQuery.set("status", status);
  if (dog) exportQuery.set("dog", dog);
  const exportSuffix = exportQuery.toString();
  return (
    <main className="mx-auto max-w-6xl px-6 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-teal">PetLens</p>
          <h1 className="text-3xl font-semibold text-navy">Data Center</h1>
          <p className="mt-2 text-sm text-muted">
            {usage.acceptingUploads
              ? `${usage.storedBytes} of ${usage.quotaBytes} bytes stored.`
              : "Storage capacity has been reached. Existing files remain available for download."}
          </p>
        </div>
        <div className="flex gap-4 text-sm">
          <Link className="text-teal underline" href={`/api/data-center/export${exportSuffix ? `?${exportSuffix}` : ""}`}>Export CSV</Link>
          <Link className="text-teal underline" href={`/api/data-center/export?format=xlsx${exportSuffix ? `&${exportSuffix}` : ""}`}>Export Excel</Link>
          <Link className="text-teal underline" href="/">Home</Link>
        </div>
      </div>
      <p className="mt-4 text-sm text-muted">
        <Link href="/data-center">Data Center</Link>
        {current ? ` / ${current.label}` : " / All files"}
      </p>
      <nav className="mt-4 flex flex-wrap gap-2" aria-label="Collections">
        <Link className="border border-line px-3 py-2 text-sm" href="/data-center">All</Link>
        {collections.map((item) => (
          <Link key={item.code} className="border border-line px-3 py-2 text-sm" href={`/data-center?collection=${item.code}`}>
            {item.label}
          </Link>
        ))}
      </nav>
      <form className="mt-4 grid gap-2 md:grid-cols-3" method="get">
        {collection ? <input type="hidden" name="collection" value={collection} /> : null}
        <input className="border border-line px-3 py-2 text-sm" name="q" defaultValue={q} placeholder="Submission, video, file, dog, or organization" />
        <input className="border border-line px-3 py-2 text-sm" name="breed" defaultValue={breed} placeholder="Breed" />
        <input className="border border-line px-3 py-2 text-sm" name="dog" defaultValue={dog} placeholder="Dog name or ID" />
        <select className="border border-line px-3 py-2 text-sm" name="cameraAngle" defaultValue={cameraAngle}>
          <option value="">Any camera angle</option>
          <option value="front">Front</option>
          <option value="side">Side</option>
          <option value="rear">Rear</option>
          <option value="multiple">Multiple</option>
          <option value="unknown">Unknown</option>
        </select>
        <select className="border border-line px-3 py-2 text-sm" name="gait" defaultValue={gait}>
          <option value="">Any gait</option>
          <option value="walk">Walk</option>
          <option value="trot">Trot</option>
          <option value="run">Run</option>
          <option value="other">Other</option>
        </select>
        <select className="border border-line px-3 py-2 text-sm" name="status" defaultValue={status}>
          <option value="">Any status</option>
          <option value="incoming">Incoming</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
          <option value="finalized">Finalized</option>
        </select>
        <button className="border border-navy px-3 py-2 text-sm font-semibold text-navy" type="submit">Filter</button>
      </form>
      {bulkId ? (
        <p className="mt-4 text-sm">
          Bulk download {bulkId}. <a className="text-teal underline" href={`/api/data-center/bulk?id=${encodeURIComponent(bulkId)}`}>Check or download the archive</a>.
        </p>
      ) : null}
      {files.length === 0 ? (
        <p className="mt-8 text-sm text-muted">No files match this view.</p>
      ) : (
        <form className="mt-6" method="post" action="/api/data-center/bulk">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-muted">
              <th className="py-2">Select</th>
              <th className="py-2">File</th>
              <th>Submission</th>
              <th>Angle / gait</th>
              <th>AI</th>
              <th>Availability</th>
            </tr>
          </thead>
          <tbody>
            {files.map((file) => (
              <tr key={`${file.kind}-${file.public_id}`} className="border-b border-line">
                <td className="py-2">
                  {file.availability === "available" ? (
                    <input type="checkbox" name="file" value={`${file.kind}:${file.public_id}`} />
                  ) : null}
                </td>
                <td className="py-2">
                  {file.kind === "video" ? (
                    <Link className="text-teal underline" href={`/data-center/videos/${file.public_id}`}>{file.original_filename}</Link>
                  ) : (
                    <a className="text-teal underline" href={`/api/data-center/documents/${file.public_id}/media`}>{file.original_filename}</a>
                  )}
                  <div className="text-xs text-muted">{file.public_id}</div>
                </td>
                <td>{file.submission_id}<div className="text-xs text-muted">{file.organization_name}</div></td>
                <td>{file.human_camera_angle || file.camera_angle_code || file.ai_camera_angle || "Unknown"} · {file.human_gait || file.gait_type_code || file.ai_gait || "Unknown"}</td>
                <td>{file.confidence_band ? `${file.confidence_band} (${file.overall_confidence ?? "n/a"})` : "Not analyzed"}</td>
                <td>{file.availability === "historical" ? "Historical reference" : file.storage_custody === "institutional" ? "Institutional storage" : "PetLens storage"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <button className="mt-4 border border-navy px-3 py-2 text-sm font-semibold text-navy" type="submit">Prepare bulk ZIP</button>
        </form>
      )}
    </main>
  );
}

function text(value: string | string[] | undefined) {
  return typeof value === "string" ? value : "";
}
