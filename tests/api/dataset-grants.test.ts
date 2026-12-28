import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GET as exportCsv } from "../../src/app/api/v1/exports/videos.csv/route";
import { GET as listVideosRoute } from "../../src/app/api/v1/videos/route";
import { GET as download } from "../../src/app/api/v1/videos/[id]/download/route";
import { GET as adminExport } from "../../src/app/api/admin/exports/route";
import { createApiToken } from "../../src/server/auth/api-tokens";
import { loginAdmin, sessionCookie } from "../../src/server/auth/admin";
import { getPool } from "../../src/server/db/pool";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

async function storedVideo(suffix: string, decision: "approved" | "incoming" = "approved") {
  const created = await sampleSubmission(suffix);
  const key = crypto.randomUUID();
  await reserveUpload({
    submissionId: created.submissionId,
    clientFileKey: key,
    name: `${suffix}.mp4`,
    relativePath: `${suffix}.mp4`,
    category: "video",
    size: 4,
    mimeType: "video/mp4",
    maxSubmissionBytes: 1000,
  });
  await recordChunk((await getPool().query<{ id: string }>("SELECT id FROM upload_sessions WHERE client_file_key = $1", [key])).rows[0]?.id ?? "", 4, `drive-${suffix}`);
  const video = await getPool().query<{ public_id: string; id: string }>("SELECT public_id, id::text FROM videos WHERE client_file_key = $1", [key]);
  await getPool().query("UPDATE videos SET review_status = $2, usage_permission_status = 'not_provided' WHERE id = $1", [video.rows[0]?.id, decision]);
  await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE public_id = $1", [created.submissionId]);
  return { submissionId: created.submissionId, videoId: video.rows[0]?.public_id ?? "" };
}

describe("dataset grants", () => {
  it("lets a dataset user export only granted approved videos and denies admin records", async () => {
    await resetDatabase();
    process.env.PETLENS_ADMIN_DEV_LOGIN = "1";
    const allowed = await storedVideo("grant-allowed");
    const blocked = await storedVideo("grant-blocked");
    const owner = await getPool().query<{ id: string }>(
      "INSERT INTO admin_users (email, display_name, role) VALUES ('owner-grant@petlens.test', 'Owner', 'owner') RETURNING id",
    );
    const dataset = await getPool().query<{ id: string }>(
      "INSERT INTO admin_users (email, display_name, role) VALUES ('data-grant@petlens.test', 'Data', 'dataset_user') RETURNING id",
    );
    await getPool().query(
      "INSERT INTO access_grants (user_id, scope_type, scope_id) VALUES ($1, 'submission', $2)",
      [dataset.rows[0]?.id, allowed.submissionId],
    );
    await getPool().query(
      `INSERT INTO usage_permission_types (code, label, description, allows_dataset_access, disposition, is_active)
       VALUES ('grant-ok', 'Grant ok', 'Allows dataset access for this test', true, 'granted', true)
       ON CONFLICT (code) DO NOTHING`,
    );
    await getPool().query("UPDATE videos SET usage_permission_code = 'grant-ok', usage_permission_status = 'provided'");
    const datasetToken = await createApiToken({
      actorUserId: Number(owner.rows[0]?.id),
      userId: Number(dataset.rows[0]?.id),
      name: "dataset",
      scopes: ["videos:read", "videos:download", "exports:create"],
    });
    const ownerToken = await createApiToken({
      actorUserId: Number(owner.rows[0]?.id),
      userId: Number(owner.rows[0]?.id),
      name: "owner",
      scopes: ["videos:read", "videos:download", "exports:create", "pii:read"],
    });
    const csv = await exportCsv(new Request("http://localhost/api/v1/exports/videos.csv", { headers: { authorization: `Bearer ${datasetToken.token}` } }));
    const csvText = await csv.text();
    assert.equal(csv.status, 200);
    assert.equal(csvText.includes(allowed.videoId), true);
    assert.equal(csvText.includes(blocked.videoId), false);
    assert.equal(csvText.includes("@"), false);
    const listed = await listVideosRoute(new Request("http://localhost/api/v1/videos?submission=" + blocked.submissionId, { headers: { authorization: `Bearer ${datasetToken.token}` } }));
    const listedBody = (await listed.json()) as { data: Array<{ id: string }> };
    assert.equal(listedBody.data.some((row) => row.id === blocked.videoId), false);
    const allowedDownload = await download(
      new Request(`http://localhost/api/v1/videos/${allowed.videoId}/download`, { headers: { authorization: `Bearer ${datasetToken.token}` } }),
      { params: Promise.resolve({ id: allowed.videoId }) },
    );
    assert.equal(allowedDownload.status, 200);
    const deniedDownload = await download(
      new Request(`http://localhost/api/v1/videos/${blocked.videoId}/download`, { headers: { authorization: `Bearer ${datasetToken.token}` } }),
      { params: Promise.resolve({ id: blocked.videoId }) },
    );
    assert.equal(deniedDownload.status, 404);
    const ownerCsv = await exportCsv(new Request("http://localhost/api/v1/exports/videos.csv", { headers: { authorization: `Bearer ${ownerToken.token}` } }));
    assert.equal((await ownerCsv.text()).includes(blocked.videoId), true);
    const ownerSession = await loginAdmin({ email: "owner-grant@petlens.test" });
    assert.equal(ownerSession.status, "authenticated");
    if (ownerSession.status !== "authenticated") return;
    const ownerCookie = sessionCookie(ownerSession.sessionId, ownerSession.csrf)[0]?.split(";")[0] ?? "";
    const ownerAdminCsv = await adminExport(new Request("http://localhost/api/admin/exports?format=csv&approved=1", { headers: { cookie: ownerCookie, host: "localhost" } }));
    assert.equal(ownerAdminCsv.status, 200);
    const { isAdministrativeRole } = await import("../../src/server/auth/admin");
    assert.equal(isAdministrativeRole("dataset_user"), false);
    assert.equal(isAdministrativeRole("reviewer"), true);

    const session = await loginAdmin({ email: "data-grant@petlens.test" });
    assert.equal(session.status, "authenticated");
    if (session.status !== "authenticated") return;
    const cookie = sessionCookie(session.sessionId, session.csrf)[0]?.split(";")[0] ?? "";
    const adminCsv = await adminExport(new Request("http://localhost/api/admin/exports?format=csv&approved=1", { headers: { cookie, host: "localhost" } }));
    assert.equal(adminCsv.status, 403);

    await getPool().query("UPDATE access_grants SET revoked_at = now() WHERE user_id = $1", [dataset.rows[0]?.id]);
    const revoked = await exportCsv(new Request("http://localhost/api/v1/exports/videos.csv", { headers: { authorization: `Bearer ${datasetToken.token}` } }));
    assert.equal((await revoked.text()).includes(allowed.videoId), false);

    await getPool().query(
      "INSERT INTO access_grants (user_id, scope_type, scope_id, expires_at) VALUES ($1, 'submission', $2, now() - interval '1 hour')",
      [dataset.rows[0]?.id, allowed.submissionId],
    );
    const expired = await exportCsv(new Request("http://localhost/api/v1/exports/videos.csv", { headers: { authorization: `Bearer ${datasetToken.token}` } }));
    assert.equal((await expired.text()).includes(allowed.videoId), false);
  });
});
