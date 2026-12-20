import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { syncInventoryTabs } from "../../src/server/google/sheets-mirror";
import { submissionPublicIdForJob } from "../../src/server/jobs/submission";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", sheetId: "sheet-audit" };

describe("sheet sync audit", () => {
  it("clears a soft-deleted portal video from the sheet and keeps a foreign row", async () => {
    await resetDatabase();
    const created = await sampleSubmission("audit-delete");
    const reserved = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "clip.mp4",
      relativePath: "clip.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    await recordChunk(reserved.id, 4, "drive-file");
    const video = await getPool().query<{ id: string; public_id: string }>("SELECT id::text, public_id FROM videos");
    await getPool().query("UPDATE videos SET deleted_at = now() WHERE id = $1", [video.rows[0]?.id]);

    const header = ["Video ID", "Submission ID", "Original filename", "Review", "Drive file id", "Drive link", "SHA-256"];
    let sheet = [
      header,
      ["FORM-VIDEO", "FORM", "old.mp4", "incoming", "abc", "", ""],
      [video.rows[0]?.public_id ?? "", created.submissionId, "clip.mp4", "incoming", "drive-file", "", ""],
    ];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = decodeURIComponent(String(input));
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      if (url.includes("fields=sheets.properties")) {
        return Response.json({ sheets: [{ properties: { title: "VIDEO INVENTORY" } }, { properties: { title: "SUBMISSIONS" } }] });
      }
      if (url.includes("VIDEO INVENTORY") && url.includes(":clear")) {
        const match = url.match(/A(\d+):Z(\d+)/);
        const start = Number(match?.[1] ?? 0);
        sheet = sheet.slice(0, start - 1);
        return Response.json({});
      }
      if (url.includes("VIDEO INVENTORY") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { values: string[][] };
        sheet = [...body.values, ...sheet.slice(body.values.length)];
        return Response.json({});
      }
      if (url.includes("VIDEO INVENTORY") && init?.method !== "PUT") return Response.json({ values: sheet });
      if (url.includes(":batchUpdate") || url.includes(":append") || url.includes(":clear") || init?.method === "PUT") return Response.json({});
      if (url.includes("/values/")) return Response.json({ values: [] });
      throw new Error(url);
    };

    await syncInventoryTabs(config, fetchImpl, created.submissionId);
    assert.equal(sheet.some((row) => row[0] === video.rows[0]?.public_id), false);
    assert.equal(sheet.some((row) => row[0] === "FORM-VIDEO"), true);
  });

  it("rejects a later change to a recorded permission answer", async () => {
    await resetDatabase();
    const created = await sampleSubmission("audit-permission");
    await assert.rejects(
      () => getPool().query(
        `UPDATE submission_permission_answers
         SET status = 'provided', permission_code = NULL
         WHERE submission_id = (SELECT id FROM submissions WHERE public_id = $1) AND permission_key = 'research'`,
        [created.submissionId],
      ),
      /immutable|permission denied|check/i,
    );
    const row = await getPool().query<{ status: string }>(
      `SELECT status FROM submission_permission_answers
       WHERE submission_id = (SELECT id FROM submissions WHERE public_id = $1) AND permission_key = 'research'`,
      [created.submissionId],
    );
    assert.equal(row.rows[0]?.status, "not_provided");
  });

  it("does not treat a job from another submission as belonging to this submission", async () => {
    await resetDatabase();
    const first = await sampleSubmission("audit-one");
    const second = await sampleSubmission("audit-two");
    assert.equal(await submissionPublicIdForJob("sheets.sync", { submissionId: first.submissionId }), first.submissionId);
    assert.notEqual(await submissionPublicIdForJob("sheets.sync", { submissionId: second.submissionId }), first.submissionId);
  });
});
