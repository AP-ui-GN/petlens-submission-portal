import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getMigratePool, getPool } from "../../src/server/db/pool";
import { finalizePortalSubmission } from "../../src/server/services/submissions";
import { reviewVideo } from "../../src/server/services/review";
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

    await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE public_id = $1", [created.submissionId]);
    await syncInventoryTabs(config, fetchImpl, created.submissionId);
    assert.equal(sheet.some((row) => row[0] === video.rows[0]?.public_id), false);
    assert.equal(sheet.some((row) => row[0] === "FORM-VIDEO"), true);
    await syncInventoryTabs(config, fetchImpl, created.submissionId);
    assert.equal(sheet.filter((row) => row[0] === "FORM-VIDEO").length, 1);
    assert.equal(sheet.some((row) => row[0] === video.rows[0]?.public_id), false);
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

  it("does not write a draft submission into the mirror", async () => {
    await resetDatabase();
    const created = await sampleSubmission("audit-draft");
    const puts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      if (url.includes("fields=sheets.properties")) return Response.json({ sheets: [{ properties: { title: "SUBMISSIONS" } }] });
      if (init?.method === "PUT") {
        puts.push(String(init.body));
        return Response.json({});
      }
      if (url.includes(":batchUpdate") || url.includes(":append") || url.includes(":clear") || url.includes("/values/")) return Response.json({ values: [] });
      throw new Error(url);
    };
    await syncInventoryTabs(config, fetchImpl, created.submissionId);
    assert.equal(puts.some((body) => body.includes(created.submissionId)), false);
  });

  it("rolls back finalization when the sync job cannot be inserted", async () => {
    await resetDatabase();
    const created = await sampleSubmission("audit-finalize-rollback");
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
    await getMigratePool().query(`
      CREATE OR REPLACE FUNCTION fail_sheet_job() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.kind = 'sheets.sync' THEN RAISE EXCEPTION 'job insert blocked'; END IF;
        RETURN NEW;
      END $$;
      DROP TRIGGER IF EXISTS fail_sheet_job ON jobs;
      CREATE TRIGGER fail_sheet_job BEFORE INSERT ON jobs FOR EACH ROW EXECUTE FUNCTION fail_sheet_job();
    `);
    try {
      await assert.rejects(() => finalizePortalSubmission({
        config: null,
        submissionId: created.submissionId,
        uploadToken: created.uploadToken ?? "",
        failedCount: 0,
        record: {
          fullName: "Ruth Chen",
          email: "r.chen.audit-finalize-rollback@northbank.edu",
          organizationName: "Northbank",
          fieldOfResearch: "Gait",
          researchDetails: "Side view.",
          notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
        },
      }), /job insert blocked/);
    } finally {
      await getMigratePool().query("DROP TRIGGER IF EXISTS fail_sheet_job ON jobs");
    }
    const status = await getPool().query<{ intake_status: string }>("SELECT intake_status FROM submissions WHERE public_id = $1", [created.submissionId]);
    assert.notEqual(status.rows[0]?.intake_status, "finalized");
    const jobs = await getPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM jobs WHERE kind = 'sheets.sync'");
    assert.equal(jobs.rows[0]?.count, 0);
  });

  it("rolls back a review when the sync job cannot be inserted", async () => {
    await resetDatabase();
    const created = await sampleSubmission("audit-review-rollback");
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
    const video = await getPool().query<{ public_id: string }>("SELECT public_id FROM videos");
    const admin = await getPool().query<{ id: string }>(
      "INSERT INTO admin_users (email, display_name, role) VALUES ('reviewer-audit@example.com', 'Reviewer', 'reviewer') RETURNING id::text",
    );
    await getMigratePool().query(`
      CREATE OR REPLACE FUNCTION fail_sheet_job() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.kind = 'sheets.sync' THEN RAISE EXCEPTION 'job insert blocked'; END IF;
        RETURN NEW;
      END $$;
      DROP TRIGGER IF EXISTS fail_sheet_job ON jobs;
      CREATE TRIGGER fail_sheet_job BEFORE INSERT ON jobs FOR EACH ROW EXECUTE FUNCTION fail_sheet_job();
    `);
    try {
      await assert.rejects(
        () => reviewVideo({ videoPublicId: video.rows[0]?.public_id ?? "", decision: "on_hold", adminId: Number(admin.rows[0]?.id) }),
        /job insert blocked/,
      );
    } finally {
      await getMigratePool().query("DROP TRIGGER IF EXISTS fail_sheet_job ON jobs");
    }
    const review = await getPool().query<{ review_status: string }>("SELECT review_status FROM videos");
    assert.equal(review.rows[0]?.review_status, "incoming");
  });

  it("does not copy a video permission override into the submission consent row", async () => {
    await resetDatabase();
    const created = await sampleSubmission("audit-video-permission");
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
    await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE public_id = $1", [created.submissionId]);
    await getMigratePool().query(
      "INSERT INTO usage_permission_types (code, label) VALUES ('audit-code', 'Audit code') ON CONFLICT DO NOTHING",
    );
    const video = await getPool().query<{ id: string }>("SELECT id::text FROM videos");
    await getPool().query(
      `INSERT INTO video_permission_answers (video_id, permission_key, status, permission_code)
       VALUES ($1, 'research', 'provided', 'audit-code')`,
      [video.rows[0]?.id],
    );
    const puts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      if (url.includes("fields=sheets.properties")) {
        return Response.json({ sheets: [{ properties: { title: "CONSENT" } }, { properties: { title: "SUBMISSIONS" } }] });
      }
      if (url.includes("CONSENT") && init?.method !== "PUT") {
        return Response.json({ values: [["Submission ID", "Owner ID", "Dog ID", "Video ID", "Submission Authorization", "Research Permission", "AI Development Permission", "AI Training Permission", "Testing Permission", "Publication Permission", "Consent Date"]] });
      }
      if (init?.method === "PUT") {
        puts.push(String(init.body));
        return Response.json({});
      }
      if (url.includes(":batchUpdate") || url.includes(":append") || url.includes(":clear") || url.includes("/values/")) return Response.json({ values: [] });
      throw new Error(url);
    };
    await syncInventoryTabs(config, fetchImpl, created.submissionId);
    const consent = puts.map((body) => JSON.parse(body) as { values: string[][] }).find((body) => body.values[0]?.[4] === "Submission Authorization");
    const row = consent?.values.find((item) => item[0] === created.submissionId);
    assert.deepEqual(row?.slice(5, 10), ["not_provided", "not_provided", "not_provided", "not_provided", "not_provided"]);
    assert.equal(puts.some((body) => body.includes("audit-code")), false);
  });

  it("does not mark sync complete when the Google call times out", async () => {
    await resetDatabase();
    const created = await sampleSubmission("audit-timeout");
    await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE public_id = $1", [created.submissionId]);
    await getPool().query(
      `INSERT INTO sheet_sync_state (entity_type, entity_id, tab, status)
       VALUES ('submission', (SELECT id FROM submissions WHERE public_id = $1), 'SUBMISSIONS', 'pending')`,
      [created.submissionId],
    );
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      throw new Error("The operation was aborted due to timeout");
    };
    await assert.rejects(() => syncInventoryTabs(config, fetchImpl, created.submissionId), /did not record|did not accept|timeout|aborted/i);
    const state = await getPool().query<{ status: string }>(
      "SELECT status FROM sheet_sync_state WHERE entity_type = 'submission' AND tab = 'SUBMISSIONS'",
    );
    assert.equal(state.rows[0]?.status, "failed");
  });

  it("removes a draft portal row and keeps a foreign row", async () => {
    await resetDatabase();
    const draft = await sampleSubmission("audit-draft-row");
    const reserved = await reserveUpload({
      submissionId: draft.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "clip.mp4",
      relativePath: "clip.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    await recordChunk(reserved.id, 4, "drive-file");
    const video = await getPool().query<{ public_id: string }>("SELECT public_id FROM videos");
    const header = ["Video ID", "Submission ID", "Original filename", "Review", "Drive file id", "Drive link", "SHA-256"];
    let sheet = [
      header,
      ["FORM-VIDEO", "FORM", "old.mp4", "incoming", "abc", "", ""],
      [video.rows[0]?.public_id ?? "", draft.submissionId, "clip.mp4", "incoming", "drive-file", "", ""],
    ];
    const fetchImpl = overlayFetch(() => sheet, (next) => {
      sheet = next;
    }, "VIDEO INVENTORY");
    await syncInventoryTabs(config, fetchImpl, draft.submissionId);
    assert.equal(sheet.some((row) => row[0] === video.rows[0]?.public_id), false);
    assert.equal(sheet.some((row) => row[0] === "FORM-VIDEO"), true);
  });

  it("clears a soft-deleted document from the last sheet row", async () => {
    await resetDatabase();
    const created = await sampleSubmission("audit-document");
    const reserved = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "notes.pdf",
      relativePath: "notes.pdf",
      category: "document",
      size: 4,
      mimeType: "application/pdf",
      maxSubmissionBytes: 1000,
    });
    await recordChunk(reserved.id, 4, "drive-doc");
    await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE public_id = $1", [created.submissionId]);
    const document = await getPool().query<{ id: string; public_id: string }>("SELECT id::text, public_id FROM documents");
    await getPool().query("UPDATE documents SET deleted_at = now() WHERE id = $1", [document.rows[0]?.id]);
    const header = ["Document ID", "Submission ID", "Original filename", "Drive file id", "Drive link", "SHA-256"];
    let sheet = [
      header,
      ["FORM-DOC", "FORM", "old.pdf", "abc", "", ""],
      [document.rows[0]?.public_id ?? "", created.submissionId, "notes.pdf", "", "", ""],
    ];
    const fetchImpl = overlayFetch(() => sheet, (next) => {
      sheet = next;
    }, "DOCUMENT INVENTORY");
    await syncInventoryTabs(config, fetchImpl, created.submissionId);
    assert.equal(sheet.some((row) => row[0] === document.rows[0]?.public_id), false);
    assert.equal(sheet.filter((row) => row[0] === "FORM-DOC").length, 1);
    await syncInventoryTabs(config, fetchImpl, created.submissionId);
    assert.equal(sheet.some((row) => row[0] === document.rows[0]?.public_id), false);
    assert.equal(sheet.filter((row) => row[0] === "FORM-DOC").length, 1);
  });

  it("does not mark a submission synced when a later tab write fails", async () => {
    await resetDatabase();
    const created = await sampleSubmission("audit-partial");
    await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE public_id = $1", [created.submissionId]);
    await getPool().query(
      `INSERT INTO sheet_sync_state (entity_type, entity_id, tab, status)
       VALUES ('submission', (SELECT id FROM submissions WHERE public_id = $1), 'SUBMISSIONS', 'pending')`,
      [created.submissionId],
    );
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = decodeURIComponent(String(input));
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      if (url.includes("fields=sheets.properties")) {
        return Response.json({ sheets: [{ properties: { title: "VIDEO INVENTORY" } }, { properties: { title: "DOCUMENT INVENTORY" } }, { properties: { title: "SUBMISSIONS" } }] });
      }
      if (url.includes("DOCUMENT INVENTORY") && init?.method === "PUT") return new Response("no", { status: 500 });
      if (url.includes(":batchUpdate") || url.includes(":clear") || url.includes(":append") || init?.method === "PUT") return Response.json({});
      if (url.includes("/values/")) return Response.json({ values: [] });
      throw new Error(url);
    };
    await assert.rejects(() => syncInventoryTabs(config, fetchImpl, created.submissionId), /did not record/);
    const state = await getPool().query<{ status: string }>(
      "SELECT status FROM sheet_sync_state WHERE entity_type = 'submission' AND tab = 'SUBMISSIONS'",
    );
    assert.equal(state.rows[0]?.status, "failed");
  });

  it("leaves a newer desired version pending when it changes during sync", async () => {
    await resetDatabase();
    const created = await sampleSubmission("audit-version");
    await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE public_id = $1", [created.submissionId]);
    await getPool().query(
      `INSERT INTO sheet_sync_state (entity_type, entity_id, tab, status, desired_version)
       VALUES ('submission', (SELECT id FROM submissions WHERE public_id = $1), 'SUBMISSIONS', 'pending', 1)`,
      [created.submissionId],
    );
    let bumped = false;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = decodeURIComponent(String(input));
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      if (url.includes("fields=sheets.properties")) return Response.json({ sheets: [{ properties: { title: "SUBMISSIONS" } }] });
      if (!bumped && init?.method === "PUT") {
        bumped = true;
        await getPool().query(
          `UPDATE sheet_sync_state SET desired_version = desired_version + 1, status = 'pending'
           WHERE entity_type = 'submission' AND tab = 'SUBMISSIONS'`,
        );
      }
      if (url.includes(":batchUpdate") || url.includes(":clear") || url.includes(":append") || init?.method === "PUT") return Response.json({});
      if (url.includes("/values/")) return Response.json({ values: [] });
      throw new Error(url);
    };
    await syncInventoryTabs(config, fetchImpl, created.submissionId);
    const state = await getPool().query<{ status: string; desired_version: string }>(
      "SELECT status, desired_version::text FROM sheet_sync_state WHERE entity_type = 'submission' AND tab = 'SUBMISSIONS'",
    );
    assert.equal(state.rows[0]?.status, "pending");
    assert.equal(state.rows[0]?.desired_version, "2");
  });

  it("keeps one row when two synchronizations run together", async () => {
    await resetDatabase();
    const created = await sampleSubmission("audit-concurrent");
    await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE public_id = $1", [created.submissionId]);
    let sheet = [["ID", "name", "email", "organization", "field", "details", "date", "video count", "document count", "Drive references", "status", "notes"]];
    const fetchImpl = overlayFetch(() => sheet, (next) => {
      sheet = next;
    }, "SUBMISSIONS");
    await Promise.all([
      syncInventoryTabs(config, fetchImpl, created.submissionId),
      syncInventoryTabs(config, fetchImpl, created.submissionId),
    ]);
    assert.equal(sheet.filter((row) => row[0] === created.submissionId).length, 1);
  });

  it("does not publish a draft when a sync job runs before finalization", async () => {
    await resetDatabase();
    const created = await sampleSubmission("audit-race");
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
    const puts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      if (url.includes("fields=sheets.properties")) return Response.json({ sheets: [{ properties: { title: "SUBMISSIONS" } }, { properties: { title: "VIDEO INVENTORY" } }] });
      if (init?.method === "PUT") {
        puts.push(String(init.body));
        return Response.json({});
      }
      if (url.includes(":batchUpdate") || url.includes(":append") || url.includes(":clear") || url.includes("/values/")) return Response.json({ values: [] });
      throw new Error(url);
    };
    await syncInventoryTabs(config, fetchImpl, created.submissionId);
    assert.equal(puts.some((body) => body.includes(created.submissionId)), false);
    const saved = await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 0,
      record: {
        fullName: "Ruth Chen",
        email: "r.chen.audit-race@northbank.edu",
        organizationName: "Northbank",
        fieldOfResearch: "Gait",
        researchDetails: "Side view.",
        notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
      },
    });
    assert.equal(saved.alreadyFinalized, false);
    const again = await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 0,
      record: {
        fullName: "Ruth Chen",
        email: "r.chen.audit-race@northbank.edu",
        organizationName: "Northbank",
        fieldOfResearch: "Gait",
        researchDetails: "Side view.",
        notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
      },
    });
    assert.equal(again.alreadyFinalized, true);
    const jobs = await getPool().query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM jobs WHERE kind = 'sheets.sync' AND status = 'queued' AND payload->>'submissionId' = $1",
      [created.submissionId],
    );
    assert.equal(jobs.rows[0]?.count, 1);
    puts.length = 0;
    await syncInventoryTabs(config, fetchImpl, created.submissionId);
    assert.equal(puts.some((body) => body.includes(created.submissionId)), true);
  });

  it("queues a sync when a finalized dog link changes", async () => {
    await resetDatabase();
    const existing = await getPool().query<{ id: string; public_id: string }>("INSERT INTO dogs DEFAULT VALUES RETURNING id::text, public_id");
    const created = await sampleSubmission("audit-dog-link");
    const { applyDogPlan, confirmDogLink } = await import("../../src/server/services/identity");
    const clientRef = crypto.randomUUID();
    const submission = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [created.submissionId]);
    await applyDogPlan(Number(submission.rows[0]?.id), [
      { clientRef, label: "Ada", claimedDogPublicId: existing.rows[0]?.public_id },
    ]);
    await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE id = $1", [submission.rows[0]?.id]);
    const entry = await getPool().query<{ id: string }>("SELECT id::text FROM dog_entries");
    const admin = await getPool().query<{ id: string }>(
      "INSERT INTO admin_users (email, display_name, role) VALUES ('linker-audit@example.com', 'Linker', 'admin') RETURNING id::text",
    );
    await confirmDogLink(Number(entry.rows[0]?.id), Number(existing.rows[0]?.id), Number(admin.rows[0]?.id));
    const jobs = await getPool().query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM jobs WHERE kind = 'sheets.sync' AND payload->>'submissionId' = $1",
      [created.submissionId],
    );
    assert.equal(jobs.rows[0]?.count, 1);
  });

  it("recovers a lost append response without a second submission row", async () => {
    await resetDatabase();
    const { upsertSubmissionRow } = await import("../../src/server/google/submit");
    const ids = ["ID"];
    let appends = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = decodeURIComponent(String(input));
      if (url.includes("fields=sheets.properties")) return Response.json({ sheets: [{ properties: { title: "SUBMISSIONS" } }] });
      if (url.includes("A1:L1")) return Response.json({ values: [["ID"]] });
      if (url.includes("A:A")) return Response.json({ values: ids.map((id) => [id]) });
      if (url.includes(":append")) {
        appends += 1;
        ids.push("PL-LOST");
        throw new Error("The operation was aborted due to timeout");
      }
      if (init?.method === "PUT") return Response.json({});
      throw new Error(url);
    };
    await upsertSubmissionRow("token", "sheet-audit", ["PL-LOST", "Ruth Chen"], fetchImpl);
    assert.equal(appends, 1);
    assert.equal(ids.filter((id) => id === "PL-LOST").length, 1);
  });
});

function rangeTab(url: string) {
  return url.match(/\/values\/([^!/:]+)!/)?.[1] ?? "";
}

function overlayFetch(read: () => string[][], write: (rows: string[][]) => void, tab: string): typeof fetch {
  return async (input, init) => {
    const url = decodeURIComponent(String(input));
    if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
    if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
    if (url.includes("fields=sheets.properties")) {
      return Response.json({ sheets: [{ properties: { title: tab } }, { properties: { title: "SUBMISSIONS" } }] });
    }
    if (rangeTab(url) === tab && url.includes(":clear")) {
      const match = url.match(/A(\d+):Z(\d+)/);
      const start = Number(match?.[1] ?? 0);
      write(read().slice(0, start - 1));
      return Response.json({});
    }
    if (rangeTab(url) === tab && init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as { values: string[][] };
      write([...body.values, ...read().slice(body.values.length)]);
      return Response.json({});
    }
    if (rangeTab(url) === tab && init?.method !== "PUT") return Response.json({ values: read() });
    if (url.includes(":batchUpdate") || url.includes(":append") || url.includes(":clear") || init?.method === "PUT") return Response.json({});
    if (url.includes("/values/")) return Response.json({ values: [] });
    throw new Error(url);
  };
}
