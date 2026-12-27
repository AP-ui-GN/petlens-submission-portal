import { NextResponse } from "next/server";
import { dataCenterScopeFromCookies } from "@/server/services/data-center-access";
import { bulkDownloadForActor, expireBulkDownloads, requestBulkDownload } from "@/server/services/bulk-download";
import { originAllowed, redirectTo } from "@/server/security/origin";
import { currentStorage } from "@/server/storage/runtime";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ ok: false, message: "The request was rejected." }, { status: 403 });
  const scope = await dataCenterScopeFromCookies();
  if (!scope) return NextResponse.json({ ok: false, message: "Sign in to download files." }, { status: 401 });
  const form = await request.formData().catch(() => null);
  const selected = form?.getAll("file").map(String) ?? [];
  try {
    const created = await requestBulkDownload(
      scope,
      selected.map((value) => {
        const [kind, publicId] = value.split(":");
        return { kind: kind ?? "video", publicId: publicId ?? "" };
      }),
    );
    return redirectTo(request, `/data-center?bulk=${encodeURIComponent(created.publicId)}`);
  } catch (error) {
    return NextResponse.json({ ok: false, message: error instanceof Error ? error.message : "The download was not started." }, { status: 400 });
  }
}

export async function GET(request: Request) {
  const scope = await dataCenterScopeFromCookies();
  if (!scope) return NextResponse.json({ ok: false, message: "Sign in to download files." }, { status: 401 });
  await expireBulkDownloads();
  const publicId = new URL(request.url).searchParams.get("id") ?? "";
  const row = await bulkDownloadForActor(publicId, scope);
  if (!row) return NextResponse.json({ ok: false, message: "The download was not found." }, { status: 404 });
  if (row.status !== "ready" || !row.object_key) {
    return NextResponse.json({ ok: true, status: row.status, publicId: row.public_id });
  }
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    return NextResponse.json({ ok: false, message: "The download has expired." }, { status: 410 });
  }
  const storage = currentStorage();
  const stream = await storage.openRead({ provider: storage.name, id: row.object_key });
  return new NextResponse(stream, {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="${row.public_id}.zip"`,
      "cache-control": "private, no-store",
    },
  });
}
