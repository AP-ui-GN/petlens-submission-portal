import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { PROTECTED_TABS } from "../../src/server/google/config";
import { syncInventoryTabs } from "../../src/server/google/sheets-mirror";
import { finalizePortalSubmission } from "../../src/server/services/submissions";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", sheetId: "sheet" };

describe("sheets mirror", () => {
  it("writes inventory tabs by replacement and does not append a second submission row", async () => {
    await resetDatabase();
    const created = await sampleSubmission("sheet");
    await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE public_id = $1", [created.submissionId]);
    const calls: string[] = [];
    let headerPresent = false;
    const ids: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? init.body : "";
      calls.push(`${init?.method ?? "GET"} ${url} ${body}`);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      if (url.includes("fields=sheets.properties")) {
        return Response.json({
          sheets: [{ properties: { title: "OWNER DATA" } }, { properties: { title: "SUBMISSIONS" } }, { properties: { title: "DOG DATA" } }],
        });
      }
      if (url.includes(":batchUpdate")) {
        for (const tab of PROTECTED_TABS) assert.equal(body.includes(`"title":"${tab}"`), false);
        return Response.json({});
      }
      if (url.includes(":clear")) return Response.json({});
      if (url.includes("A1%3AL1") || url.includes("A1:L1")) {
        return Response.json(headerPresent ? { values: [["ID"]] } : {});
      }
      if (url.includes("A%3AA")) return Response.json({ values: [["ID"], ...ids.map((id) => [id])] });
      if (url.includes(":append")) {
        if (!headerPresent) headerPresent = true;
        else if (!ids.includes(created.submissionId)) ids.push(created.submissionId);
        return Response.json({ updates: { updatedRows: 1 } });
      }
      if (init?.method === "PUT") return Response.json({});
      if (url.includes("/values/")) return Response.json({});
      throw new Error(`unexpected ${url}`);
    };
    await syncInventoryTabs(config, fetchImpl);
    const afterFirst = calls.filter((call) => call.includes("PUT") && call.includes(created.submissionId)).length;
    await syncInventoryTabs(config, fetchImpl);
    const afterSecond = calls.filter((call) => call.includes("PUT") && call.includes(created.submissionId)).length;
    assert.ok(afterFirst >= 1);
    assert.equal(afterSecond, afterFirst * 2);
    assert.equal(calls.some((call) => call.includes(":append")), false);
    assert.equal(calls.some((call) => call.includes(":batchUpdate") && call.includes("DOG INVENTORY")), true);
    assert.equal(calls.some((call) => call.includes(":batchUpdate") && call.includes('"title":"OWNER DATA"')), false);
  });

  it("retries a transient Sheets 500 and still records the inventory", async () => {
    await resetDatabase();
    let failures = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      if (url.includes("fields=sheets.properties")) return Response.json({ sheets: [{ properties: { title: "SUBMISSIONS" } }] });
      if (failures < 1 && url.includes("/values/") && init?.method === "PUT") {
        failures += 1;
        return new Response("no", { status: 500 });
      }
      if (url.includes(":batchUpdate") || url.includes(":clear") || url.includes(":append") || url.includes("/values/")) return Response.json({ values: [] });
      throw new Error(url);
    };
    await syncInventoryTabs(config, fetchImpl);
    assert.equal(failures, 1);
  });

  it("does not write a reporting tab whose header belongs to someone else", async () => {
    await resetDatabase();
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      if (url.includes("fields=sheets.properties")) return Response.json({ sheets: [{ properties: { title: "VIDEO INVENTORY" } }] });
      if (url.includes("VIDEO%20INVENTORY") && init?.method !== "PUT") return Response.json({ values: [["Legacy column", "Keep me"]] });
      if (url.includes("/values/") || url.includes(":batchUpdate") || url.includes(":append")) return Response.json({ values: [] });
      throw new Error(url);
    };
    await assert.rejects(() => syncInventoryTabs(config, fetchImpl), /different header/);
    assert.equal(calls.some((call) => call.startsWith("PUT")), false);
  });

  it("stops before any sheet write when the Google account is not petlens.app@gmail.com", async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "other@example.com" } });
      throw new Error(url);
    };
    await assert.rejects(() => syncInventoryTabs(config, fetchImpl), /not petlens.app@gmail.com/);
    assert.equal(calls.some((call) => call.includes("spreadsheets")), false);
  });

  it("keeps a finalized submission when Sheets is unavailable", async () => {
    await resetDatabase();
    const created = await sampleSubmission("sheet-down");
    const reserved = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "clip.mp4",
      relativePath: "clip.mp4",
      category: "video",
      size: 10,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    await recordChunk(reserved.id, 10, "drive-file");
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      return new Response("no", { status: 500 });
    };
    const saved = await finalizePortalSubmission({
      config,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 0,
      record: {
        fullName: "Ruth Chen",
        email: "r.chen.sheet-down@northbank.edu",
        organizationName: "Northbank",
        fieldOfResearch: "Gait",
        researchDetails: "Side-view trot trials.",
        notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
      },
      fetchImpl,
    });
    assert.equal(saved.syncPending, true);
    const status = await getPool().query<{ intake_status: string }>("SELECT intake_status FROM submissions WHERE public_id = $1", [
      created.submissionId,
    ]);
    assert.equal(status.rows[0]?.intake_status, "finalized");
    const jobs = await getPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM jobs WHERE kind = 'sheets.sync'");
    assert.ok((jobs.rows[0]?.count ?? 0) >= 1);
  });
});
