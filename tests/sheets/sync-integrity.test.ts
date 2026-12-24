import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { syncInventoryTabs } from "../../src/server/google/sheets-mirror";
import { enqueueSheetSync } from "../../src/server/google/sync-queue";
import { requeueFailedJob } from "../../src/server/jobs/queue";
import { submissionPublicIdForJob } from "../../src/server/jobs/submission";
import { reviewVideo } from "../../src/server/services/review";
import { finalizePortalSubmission } from "../../src/server/services/submissions";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", sheetId: "sheet-test" };

function sheetFetch(puts: string[], reads: Record<string, string[][]>) {
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = decodeURIComponent(String(input));
    if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
    if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
    if (url.includes("fields=sheets.properties")) {
      return Response.json({
        sheets: ["SUBMISSIONS", "OWNER DATA", "DOG DATA", "CONSENT", "VIDEO INVENTORY", "DOCUMENT INVENTORY", "DOG INVENTORY", "DOG ENTRIES", "ARCHIVE INVENTORY", "BATCH SUBMISSIONS"].map((title) => ({
          properties: { title },
        })),
      });
    }
    if (url.includes(":batchUpdate") || url.includes(":clear") || url.includes(":append")) return Response.json({});
    if (init?.method === "PUT") {
      puts.push(typeof init.body === "string" ? init.body : "");
      return Response.json({});
    }
    const tab = Object.keys(reads).find((name) => url.includes(name));
    if (tab) return Response.json({ values: reads[tab] });
    if (url.includes("/values/")) return Response.json({ values: [] });
    throw new Error(url);
  };
  return fetchImpl;
}

describe("sheet sync integrity", () => {
  it("queues a full sync on finalize and does not mark the submission synced before the worker runs", async () => {
    await resetDatabase();
    const created = await sampleSubmission("sync-queue");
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
    const saved = await finalizePortalSubmission({
      config,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 0,
      record: {
        fullName: "Ruth Chen",
        email: "r.chen.sync-queue@northbank.edu",
        organizationName: "Northbank",
        fieldOfResearch: "Gait",
        researchDetails: "Side view.",
        notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
      },
      fetchImpl: async () => {
        throw new Error("finalize must not call Google");
      },
    });
    assert.equal(saved.syncPending, true);
    const state = await getPool().query<{ status: string }>(
      "SELECT status FROM sheet_sync_state WHERE entity_type = 'submission' AND tab = 'SUBMISSIONS'",
    );
    assert.equal(state.rows[0]?.status, "pending");
    const jobs = await getPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM jobs WHERE kind = 'sheets.sync' AND status = 'queued'");
    assert.equal(jobs.rows[0]?.count, 1);
  });

  it("writes five independent permission answers and keeps a foreign video row", async () => {
    await resetDatabase();
    const created = await sampleSubmission("perm");
    await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE public_id = $1", [created.submissionId]);
    await getPool().query(
      `UPDATE submission_permission_answers SET status = 'unknown' WHERE submission_id = (SELECT id FROM submissions WHERE public_id = $1) AND permission_key = 'research'`,
      [created.submissionId],
    ).catch(() => undefined);
    const puts: string[] = [];
    await syncInventoryTabs(config, sheetFetch(puts, {
      "VIDEO INVENTORY": [
        ["Video ID", "Submission ID", "Original filename", "Review", "Drive file id", "Drive link", "SHA-256"],
        ["FORM-VIDEO", "FORM", "old.mp4", "incoming", "abc", "", ""],
      ],
      CONSENT: [["Submission ID", "Owner ID", "Dog ID", "Video ID", "Submission Authorization", "Research Permission", "AI Development Permission", "AI Training Permission", "Testing Permission", "Publication Permission", "Consent Date"]],
    }), created.submissionId);
    const consent = puts.map((body) => JSON.parse(body) as { values: string[][] }).find((body) => body.values[0]?.[0] === "Submission ID" && body.values[0]?.[4] === "Submission Authorization");
    const row = consent?.values.find((item) => item[0] === created.submissionId);
    assert.ok(row);
    assert.equal(row[4], "placeholder-not-for-production");
    assert.deepEqual(row.slice(5, 10), ["not_provided", "not_provided", "not_provided", "not_provided", "not_provided"]);
    const videos = puts.map((body) => JSON.parse(body) as { values: string[][] }).find((body) => body.values[0]?.[0] === "Video ID");
    assert.equal(videos?.values.some((item) => item[0] === "FORM-VIDEO"), true);
  });

  it("refuses a header with an extra column and does not write that tab", async () => {
    await resetDatabase();
    const puts: string[] = [];
    await assert.rejects(
      () => syncInventoryTabs(config, sheetFetch(puts, {
        "VIDEO INVENTORY": [["Video ID", "Submission ID", "Original filename", "Review", "Drive file id", "Drive link", "SHA-256", "Extra"]],
      })),
      /different header/,
    );
    assert.equal(puts.some((body) => body.includes("Extra")), false);
  });

  it("drops a soft-deleted portal video and queues sync after a review", async () => {
    await resetDatabase();
    const created = await sampleSubmission("deleted-video");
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
    const video = await getPool().query<{ public_id: string; id: string }>("SELECT public_id, id::text FROM videos");
    await getPool().query("UPDATE videos SET deleted_at = now() WHERE id = $1", [video.rows[0]?.id]);
    const puts: string[] = [];
    await syncInventoryTabs(config, sheetFetch(puts, {
      "VIDEO INVENTORY": [
        ["Video ID", "Submission ID", "Original filename", "Review", "Drive file id", "Drive link", "SHA-256"],
        [video.rows[0]?.public_id ?? "", created.submissionId, "clip.mp4", "incoming", "drive-file", "", ""],
      ],
    }));
    const written = puts.map((body) => JSON.parse(body) as { values: string[][] }).find((body) => body.values[0]?.[0] === "Video ID");
    assert.equal(written?.values.some((item) => item[0] === video.rows[0]?.public_id), false);

    await getPool().query("UPDATE videos SET deleted_at = NULL WHERE id = $1", [video.rows[0]?.id]);
    const admin = await getPool().query<{ id: string }>(
      "INSERT INTO admin_users (email, display_name, role) VALUES ('reviewer@example.com', 'Reviewer', 'reviewer') RETURNING id::text",
    );
    await reviewVideo({ videoPublicId: video.rows[0]?.public_id ?? "", decision: "approved", adminId: Number(admin.rows[0]?.id) });
    const jobs = await getPool().query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM jobs WHERE kind = 'sheets.sync' AND payload->>'submissionId' = $1",
      [created.submissionId],
    );
    assert.ok((jobs.rows[0]?.count ?? 0) >= 1);
  });

  it("resets attempts on manual retry and resolves the submission that owns a job", async () => {
    await resetDatabase();
    const created = await sampleSubmission("retry-owner");
    const failed = await getPool().query<{ id: string }>(
      `INSERT INTO jobs (kind, payload, status, attempts, max_attempts, last_error)
       VALUES ('sheets.sync', $1::jsonb, 'failed', 8, 8, 'Sheets failed') RETURNING id::text`,
      [JSON.stringify({ submissionId: created.submissionId })],
    );
    assert.equal(await submissionPublicIdForJob("sheets.sync", { submissionId: created.submissionId }), created.submissionId);
    assert.equal(await requeueFailedJob(Number(failed.rows[0]?.id)), true);
    const row = await getPool().query<{ status: string; attempts: number; last_error: string | null }>(
      "SELECT status, attempts, last_error FROM jobs WHERE id = $1",
      [failed.rows[0]?.id],
    );
    assert.equal(row.rows[0]?.status, "queued");
    assert.equal(row.rows[0]?.attempts, 0);
    assert.equal(row.rows[0]?.last_error, "Sheets failed");
    await enqueueSheetSync(created.submissionId);
    await enqueueSheetSync(created.submissionId);
    const queued = await getPool().query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM jobs WHERE kind = 'sheets.sync' AND status = 'queued' AND payload->>'submissionId' = $1",
      [created.submissionId],
    );
    assert.equal(queued.rows[0]?.count, 1);
  });
});
