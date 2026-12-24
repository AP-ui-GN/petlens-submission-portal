import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { syncInventoryTabs } from "../../src/server/google/sheets-mirror";
import { updateVideoMetadata } from "../../src/server/services/identity";
import { FINALIZED_MUTATION_MESSAGE, finalizePortalSubmission } from "../../src/server/services/submissions";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

const record = {
  fullName: "Ruth Chen",
  email: "r.chen.freeze@northbank.edu",
  organizationName: "Northbank",
  fieldOfResearch: "Gait",
  researchDetails: "Side view.",
  notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
};

function recordFor(suffix: string) {
  return { ...record, email: `r.chen.${suffix}@northbank.edu` };
}

async function uploadedSubmission(suffix: string) {
  const created = await sampleSubmission(suffix);
  const key = crypto.randomUUID();
  const session = await reserveUpload({
    submissionId: created.submissionId,
    clientFileKey: key,
    name: "clip.mp4",
    relativePath: "clip.mp4",
    category: "video",
    size: 4,
    mimeType: "video/mp4",
    maxSubmissionBytes: 1000,
  });
  await recordChunk(session.id, 4, "drive-file");
  return { created, key };
}

describe("finalized submission freeze", () => {
  it("allows an upload before finalization and rejects later researcher changes", async () => {
    await resetDatabase();
    const { created, key } = await uploadedSubmission("freeze");
    const before = await getPool().query<{ intake_status: string }>("SELECT intake_status FROM submissions WHERE public_id = $1", [created.submissionId]);
    assert.notEqual(before.rows[0]?.intake_status, "finalized");
    await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 0,
      record: recordFor("freeze"),
    });
    await assert.rejects(
      () => reserveUpload({
        submissionId: created.submissionId,
        clientFileKey: crypto.randomUUID(),
        name: "later.mp4",
        relativePath: "later.mp4",
        category: "video",
        size: 4,
        mimeType: "video/mp4",
        maxSubmissionBytes: 1000,
      }),
      new RegExp(FINALIZED_MUTATION_MESSAGE),
    );
    const submission = await getPool().query<{ id: string; intake_status: string }>(
      "SELECT id::text, intake_status FROM submissions WHERE public_id = $1",
      [created.submissionId],
    );
    assert.equal(submission.rows[0]?.intake_status, "finalized");
    await assert.rejects(
      () => updateVideoMetadata(Number(submission.rows[0]?.id), key, { gaitTypeStatus: "unknown" }),
      /finalized/,
    );
    const videos = await getPool().query<{ count: number; gait: string }>(
      "SELECT COUNT(*)::int AS count, MIN(gait_type_status) AS gait FROM videos",
    );
    assert.equal(videos.rows[0]?.count, 1);
    assert.equal(videos.rows[0]?.gait, "not_provided");
  });

  it("does not reopen a finalized submission when a reservation races with finalize", async () => {
    await resetDatabase();
    const { created } = await uploadedSubmission("freeze-race");
    const raced = await Promise.allSettled([
      finalizePortalSubmission({
        config: null,
        submissionId: created.submissionId,
        uploadToken: created.uploadToken ?? "",
        failedCount: 0,
        record: recordFor("freeze-race"),
      }),
      reserveUpload({
        submissionId: created.submissionId,
        clientFileKey: crypto.randomUUID(),
        name: "race.mp4",
        relativePath: "race.mp4",
        category: "video",
        size: 4,
        mimeType: "video/mp4",
        maxSubmissionBytes: 1000,
      }),
    ]);
    const status = await getPool().query<{ intake_status: string }>("SELECT intake_status FROM submissions WHERE public_id = $1", [created.submissionId]);
    const finalizeResult = raced[0];
    const reserve = raced[1];
    if (reserve?.status === "fulfilled") {
      assert.equal(finalizeResult?.status, "rejected");
      assert.notEqual(status.rows[0]?.intake_status, "finalized");
      const videos = await getPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM videos");
      assert.equal(videos.rows[0]?.count, 2);
    } else {
      assert.equal(finalizeResult?.status, "fulfilled");
      assert.equal(status.rows[0]?.intake_status, "finalized");
    }
    if (status.rows[0]?.intake_status === "finalized") {
      await assert.rejects(
        () => reserveUpload({
          submissionId: created.submissionId,
          clientFileKey: crypto.randomUUID(),
          name: "after.mp4",
          relativePath: "after.mp4",
          category: "video",
          size: 4,
          mimeType: "video/mp4",
          maxSubmissionBytes: 1000,
        }),
        new RegExp(FINALIZED_MUTATION_MESSAGE),
      );
    }
  });

  it("keeps a finalized submission on the research mirror after a rejected upload", async () => {
    await resetDatabase();
    const { created } = await uploadedSubmission("freeze-mirror");
    await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 0,
      record: recordFor("freeze-mirror"),
    });
    await assert.rejects(() => reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "nope.mp4",
      relativePath: "nope.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    }));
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
      if (url.includes(":batchUpdate") || url.includes(":clear") || url.includes("/values/")) return Response.json({ values: [] });
      throw new Error(url);
    };
    await syncInventoryTabs({ clientId: "c", clientSecret: "s", refreshToken: "r", sheetId: "sheet-freeze" }, fetchImpl, created.submissionId);
    assert.equal(puts.some((body) => body.includes(created.submissionId)), true);
  });
});
