import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GET as exportCsv } from "../../src/app/api/v1/exports/videos.csv/route";
import { GET as download } from "../../src/app/api/v1/videos/[id]/download/route";
import { createApiToken } from "../../src/server/auth/api-tokens";
import { getPool } from "../../src/server/db/pool";
import { readDownloadToken } from "../../src/server/services/exports";
import { resetDatabase } from "../helpers/db";

describe("dataset access", () => {
  it("excludes researcher fields from the default csv and rejects a tampered download token", async () => {
    await resetDatabase();
    const admin = await getPool().query<{ id: string }>(
      `INSERT INTO admin_users (email, display_name, role) VALUES ('owner@petlens.test', 'Owner', 'owner') RETURNING id`,
    );
    const issued = await createApiToken({
      userId: Number(admin.rows[0]?.id),
      name: "training",
      scopes: ["videos:read", "videos:download", "exports:create"],
    });
    const response = await exportCsv(new Request("http://localhost/api/v1/exports/videos.csv", { headers: { authorization: `Bearer ${issued.token}` } }));
    const csv = await response.text();
    assert.equal(response.status, 200);
    assert.equal(csv.includes("email"), false);
    assert.equal(csv.includes("@"), false);
    const signed = readDownloadToken("tampered.token");
    assert.equal(signed, null);
    const missing = await download(new Request("http://localhost/api/v1/videos/VID-000001/download", { headers: { authorization: "Bearer nope" } }), {
      params: Promise.resolve({ id: "VID-000001" }),
    });
    assert.equal(missing.status, 401);
  });
});
