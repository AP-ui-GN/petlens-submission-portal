import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { syncInventoryTabs } from "../../src/server/google/sheets-mirror";
import { uploadDriveRange } from "../../src/server/google/ranges";
import { applyDogPlan } from "../../src/server/services/identity";
import { authorizeSubmission, createResearchSubmission, finalizePortalSubmission } from "../../src/server/services/submissions";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { consentProof, resetDatabase, sampleSubmission } from "../helpers/db";

const record = {
  fullName: "Ruth Chen",
  email: "r.chen.harden@northbank.edu",
  organizationName: "Northbank",
  fieldOfResearch: "Gait",
  researchDetails: "Side view.",
  notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
};

async function storeVideo(submissionId: string, name: string) {
  const key = crypto.randomUUID();
  const session = await reserveUpload({
    submissionId,
    clientFileKey: key,
    name,
    relativePath: name,
    category: "video",
    size: 4,
    mimeType: "video/mp4",
    maxSubmissionBytes: 10_000,
  });
  await recordChunk(session.id, 4, `drive-${key}`);
  return key;
}

describe("hardening reproductions", () => {
  it("keeps the researcher name recorded on an earlier submission", async () => {
    await resetDatabase();
    const proof = await consentProof();
    const first = await createResearchSubmission({
      ...record,
      email: "same.person@northbank.edu",
      fullName: "Ruth Chen",
      idempotencyKey: crypto.randomUUID(),
      ...proof,
    });
    await storeVideo(first.submissionId, "first.mp4");
    await finalizePortalSubmission({
      config: null,
      submissionId: first.submissionId,
      uploadToken: first.uploadToken ?? "",
      failedCount: 0,
      record: { ...record, email: "same.person@northbank.edu", fullName: "Ruth Chen" },
    });
    const second = await createResearchSubmission({
      ...record,
      email: "same.person@northbank.edu",
      fullName: "Ruth Chen-Alvarez",
      idempotencyKey: crypto.randomUUID(),
      ...proof,
    });
    await storeVideo(second.submissionId, "second.mp4");
    await finalizePortalSubmission({
      config: null,
      submissionId: second.submissionId,
      uploadToken: second.uploadToken ?? "",
      failedCount: 0,
      record: { ...record, email: "same.person@northbank.edu", fullName: "Ruth Chen-Alvarez" },
    });

    const puts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = decodeURIComponent(String(input));
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      if (url.includes("fields=sheets.properties")) {
        return Response.json({
          sheets: ["SUBMISSIONS", "OWNER DATA", "VIDEO INVENTORY", "DOCUMENT INVENTORY", "DOG INVENTORY", "DOG ENTRIES", "ARCHIVE INVENTORY", "DOG DATA", "CONSENT", "BATCH SUBMISSIONS"].map((title) => ({
            properties: { title },
          })),
        });
      }
      if (init?.method === "PUT") {
        puts.push(String(init.body));
        return Response.json({});
      }
      if (url.includes("/values/")) return Response.json({ values: [] });
      if (url.includes(":batchUpdate") || url.includes(":clear")) return Response.json({});
      throw new Error(url);
    };
    await syncInventoryTabs({ clientId: "c", clientSecret: "s", refreshToken: "r", sheetId: "sheet-harden" }, fetchImpl, first.submissionId);
    const bodies = puts.map((body) => JSON.parse(body) as { values: string[][] });
    const submissions = bodies.find((body) => body.values[0]?.[0] === "ID" && body.values[0]?.[1] === "name");
    const firstRow = submissions?.values.find((row) => row[0] === first.submissionId);
    assert.equal(firstRow?.[1], "Ruth Chen");
  });

  it("returns a usable upload token when the same create request is repeated", async () => {
    await resetDatabase();
    const proof = await consentProof();
    const key = crypto.randomUUID();
    const input = { ...record, email: "retry.create@northbank.edu", idempotencyKey: key, ...proof };
    const first = await createResearchSubmission(input);
    assert.equal(typeof first.uploadToken, "string");
    const repeated = await createResearchSubmission(input);
    assert.equal(repeated.submissionId, first.submissionId);
    assert.equal(repeated.alreadyExisted, true);
    assert.equal(typeof repeated.uploadToken, "string");
    assert.ok(repeated.uploadToken);
    assert.equal(await authorizeSubmission(first.submissionId, first.uploadToken ?? ""), null);
    assert.ok(await authorizeSubmission(repeated.submissionId, repeated.uploadToken ?? ""));
    const stranger = await createResearchSubmission({ ...input, email: "other.person@northbank.edu" });
    assert.equal(stranger.uploadToken, null);
    const count = await getPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM submissions");
    assert.equal(count.rows[0]?.count, 1);
  });

  it("refuses finalization while another upload is still in progress", async () => {
    await resetDatabase();
    const created = await sampleSubmission("harden-finalize");
    await storeVideo(created.submissionId, "done.mp4");
    await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "still-going.mp4",
      relativePath: "still-going.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 10_000,
    });
    await assert.rejects(
      () =>
        finalizePortalSubmission({
          config: null,
          submissionId: created.submissionId,
          uploadToken: created.uploadToken ?? "",
          failedCount: 0,
          record: { ...record, email: "r.chen.harden-finalize@northbank.edu" },
        }),
      /still|progress|finished|uploading/i,
    );
    const status = await getPool().query<{ intake_status: string }>("SELECT intake_status FROM submissions WHERE public_id = $1", [
      created.submissionId,
    ]);
    assert.notEqual(status.rows[0]?.intake_status, "finalized");
    const partial = await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 1,
      record: { ...record, email: "r.chen.harden-finalize@northbank.edu" },
    });
    assert.equal(partial.partial, true);
    const closed = await getPool().query<{ status: string }>(
      "SELECT status FROM upload_sessions WHERE original_filename = 'still-going.mp4'",
    );
    assert.equal(closed.rows[0]?.status, "aborted");
    assert.equal(partial.videoCount, 1);
  });

  it("does not count or mirror a video that was reserved and never stored", async () => {
    await resetDatabase();
    const created = await sampleSubmission("harden-pending");
    await storeVideo(created.submissionId, "saved.mp4");
    await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "never-stored.mp4",
      relativePath: "never-stored.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 10_000,
    });
    const saved = await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 1,
      record: { ...record, email: "r.chen.harden-pending@northbank.edu" },
    });
    assert.equal(saved.videoCount, 1);
    const puts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = decodeURIComponent(String(input));
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      if (url.includes("fields=sheets.properties")) {
        return Response.json({ sheets: ["SUBMISSIONS", "VIDEO INVENTORY"].map((title) => ({ properties: { title } })) });
      }
      if (init?.method === "PUT") {
        puts.push(String(init.body));
        return Response.json({});
      }
      if (url.includes("/values/") || url.includes(":batchUpdate") || url.includes(":clear")) return Response.json({ values: [] });
      throw new Error(url);
    };
    await syncInventoryTabs({ clientId: "c", clientSecret: "s", refreshToken: "r", sheetId: "sheet-pending" }, fetchImpl, created.submissionId);
    const bodies = puts.map((body) => JSON.parse(body) as { values?: string[][] });
    const videos = bodies.find((body) => body.values?.[0]?.[0] === "Video ID");
    assert.equal(videos?.values?.some((row) => row[3] === "never-stored.mp4"), false);
    assert.equal(videos?.values?.some((row) => row[3] === "saved.mp4"), true);
  });

  it("does not merge dogs that only share a label", async () => {
    await resetDatabase();
    const first = await sampleSubmission("harden-dog-a");
    const second = await sampleSubmission("harden-dog-b");
    const firstKey = await storeVideo(first.submissionId, "same-name.mp4");
    const secondKey = await storeVideo(second.submissionId, "same-name.mp4");
    const firstId = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [first.submissionId]);
    const secondId = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [second.submissionId]);
    await applyDogPlan(Number(firstId.rows[0]?.id), [{ clientRef: crypto.randomUUID(), label: "Maple", files: [firstKey] }]);
    await applyDogPlan(Number(secondId.rows[0]?.id), [{ clientRef: crypto.randomUUID(), label: "Maple", files: [secondKey] }]);
    const dogs = await getPool().query<{ public_id: string; submission_id: string }>(
      `SELECT dogs.public_id, dog_entries.submission_id::text
       FROM dog_entries JOIN dogs ON dogs.id = dog_entries.dog_id
       ORDER BY dog_entries.id`,
    );
    assert.equal(dogs.rows.length, 2);
    assert.notEqual(dogs.rows[0]?.public_id, dogs.rows[1]?.public_id);
  });

  it("retries a Drive chunk after HTTP 429 instead of failing the upload", async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) return new Response("slow down", { status: 429 });
      return Response.json({ id: "drive-after-retry" });
    };
    const pushed = await uploadDriveRange("https://upload.example/session", 0, 3, 4, new Uint8Array([1, 2, 3, 4]), fetchImpl);
    assert.equal(pushed.fileId, "drive-after-retry");
    assert.equal(calls, 2);
  });
});
