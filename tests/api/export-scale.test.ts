import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GET as exportCsv } from "../../src/app/api/v1/exports/videos.csv/route";
import { GET as adminExport } from "../../src/app/api/admin/exports/route";
import { createApiToken } from "../../src/server/auth/api-tokens";
import { loginAdmin, sessionCookie } from "../../src/server/auth/admin";
import { getPool } from "../../src/server/db/pool";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("large csv export", () => {
  it("exports more than 500 videos and keeps dataset grants in force", async () => {
    await resetDatabase();
    process.env.PETLENS_ADMIN_DEV_LOGIN = "1";
    const created = await sampleSubmission("export-scale");
    const submission = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [created.submissionId]);
    await getPool().query(
      `INSERT INTO videos (submission_id, client_file_key, review_status)
       SELECT $1, 'scale-' || n, 'approved' FROM generate_series(1, 501) AS n`,
      [submission.rows[0]?.id],
    );
    await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE id = $1", [submission.rows[0]?.id]);
    const owner = await getPool().query<{ id: string }>(
      "INSERT INTO admin_users (email, display_name, role) VALUES ('owner-scale@petlens.test', 'Owner', 'owner') RETURNING id",
    );
    const token = await createApiToken({
      actorUserId: Number(owner.rows[0]?.id),
      userId: Number(owner.rows[0]?.id),
      name: "owner",
      scopes: ["exports:create"],
    });
    const csv = await exportCsv(new Request("http://localhost/api/v1/exports/videos.csv", { headers: { authorization: `Bearer ${token.token}` } }));
    const text = await csv.text();
    const lines = text.trim().split("\n");
    assert.equal(csv.status, 200);
    assert.equal(lines.length, 502);
    const exported = await getPool().query<{ row_count: number }>("SELECT row_count FROM dataset_exports ORDER BY id DESC LIMIT 1");
    assert.equal(exported.rows[0]?.row_count, 501);

    const session = await loginAdmin({ email: "owner-scale@petlens.test" });
    assert.equal(session.status, "authenticated");
    if (session.status !== "authenticated") return;
    const cookie = sessionCookie(session.sessionId, session.csrf)[0]?.split(";")[0] ?? "";
    const adminCsv = await adminExport(new Request("http://localhost/api/admin/exports", { headers: { cookie, host: "localhost" } }));
    assert.equal((await adminCsv.text()).trim().split("\n").length, 502);
  });
});
