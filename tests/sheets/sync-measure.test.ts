import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { syncInventoryTabs } from "../../src/server/google/sheets-mirror";
import { reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("sheet sync measurement", () => {
  it("records mocked sync cost for 100 video rows without calling Google", async () => {
    await resetDatabase();
    const created = await sampleSubmission("measure");
    for (let index = 0; index < 100; index += 1) {
      await reserveUpload({
        submissionId: created.submissionId,
        clientFileKey: crypto.randomUUID(),
        name: `clip-${index}.mp4`,
        relativePath: `clip-${index}.mp4`,
        category: "video",
        size: 4,
        mimeType: "video/mp4",
        maxSubmissionBytes: 1000 * 1000,
      });
    }
    await getPool().query("UPDATE storage_objects SET status = 'stored', provider_object_id = 'measure-' || id WHERE status = 'pending'");
    await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE public_id = $1", [created.submissionId]);
    let calls = 0;
    let largest = 0;
    const started = Date.now();
    const heapBefore = process.memoryUsage().heapUsed;
    const fetchImpl: typeof fetch = async (input, init) => {
      calls += 1;
      const body = typeof init?.body === "string" ? init.body : "";
      largest = Math.max(largest, body.length);
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      if (url.includes("fields=sheets.properties")) {
        return Response.json({
          sheets: ["SUBMISSIONS", "VIDEO INVENTORY", "DOCUMENT INVENTORY", "DOG INVENTORY", "DOG ENTRIES", "ARCHIVE INVENTORY", "BATCH SUBMISSIONS"].map((title) => ({
            properties: { title },
          })),
        });
      }
      if (url.includes(":batchUpdate") || url.includes(":clear") || init?.method === "PUT") return Response.json({});
      if (url.includes("/values/")) return Response.json({ values: [] });
      throw new Error(url);
    };
    await syncInventoryTabs({ clientId: "c", clientSecret: "s", refreshToken: "r", sheetId: "sheet-measure" }, fetchImpl, created.submissionId);
    const elapsed = Date.now() - started;
    const heapMb = Math.round((process.memoryUsage().heapUsed - heapBefore) / 1024 / 1024);
    assert.ok(calls > 0);
    assert.ok(largest > 0);
    assert.ok(elapsed < 30_000, `mocked 100-row sync took ${elapsed}ms with ${calls} calls, largest body ${largest}, heap ${heapMb}MB`);
    console.log(JSON.stringify({ videos: 100, elapsedMs: elapsed, calls, largestBodyBytes: largest, heapMb }));
  });

  it("records mocked sync cost for 500 video rows without calling Google", async () => {
    await resetDatabase();
    const created = await sampleSubmission("measure-500");
    for (let index = 0; index < 500; index += 1) {
      await reserveUpload({
        submissionId: created.submissionId,
        clientFileKey: crypto.randomUUID(),
        name: `clip-${index}.mp4`,
        relativePath: `clip-${index}.mp4`,
        category: "video",
        size: 4,
        mimeType: "video/mp4",
        maxSubmissionBytes: 10 * 1000 * 1000,
      });
    }
    await getPool().query("UPDATE storage_objects SET status = 'stored', provider_object_id = 'measure-' || id WHERE status = 'pending'");
    await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE public_id = $1", [created.submissionId]);
    let calls = 0;
    let largest = 0;
    const started = Date.now();
    const fetchImpl: typeof fetch = async (input, init) => {
      calls += 1;
      const body = typeof init?.body === "string" ? init.body : "";
      largest = Math.max(largest, body.length);
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      if (url.includes("fields=sheets.properties")) {
        return Response.json({
          sheets: ["SUBMISSIONS", "VIDEO INVENTORY", "DOCUMENT INVENTORY", "DOG INVENTORY", "DOG ENTRIES", "ARCHIVE INVENTORY", "BATCH SUBMISSIONS"].map((title) => ({
            properties: { title },
          })),
        });
      }
      if (url.includes(":batchUpdate") || url.includes(":clear") || init?.method === "PUT") return Response.json({});
      if (url.includes("/values/")) return Response.json({ values: [] });
      throw new Error(url);
    };
    await syncInventoryTabs({ clientId: "c", clientSecret: "s", refreshToken: "r", sheetId: "sheet-measure" }, fetchImpl, created.submissionId);
    const elapsed = Date.now() - started;
    console.log(JSON.stringify({ videos: 500, elapsedMs: elapsed, calls, largestBodyBytes: largest }));
    assert.ok(calls > 0);
    assert.ok(largest > 0);
  });

  it("records mocked sync cost for 1000, 2000, 2500, and 5000 video rows without calling Google", async () => {
    for (const count of [1000, 2000, 2500, 5000]) {
      await resetDatabase();
      const created = await sampleSubmission(`measure-${count}`);
      for (let index = 0; index < count; index += 1) {
        await reserveUpload({
          submissionId: created.submissionId,
          clientFileKey: crypto.randomUUID(),
          name: `clip-${index}.mp4`,
          relativePath: `clip-${index}.mp4`,
          category: "video",
          size: 4,
          mimeType: "video/mp4",
          maxSubmissionBytes: 40 * 1000 * 1000,
        });
      }
      await getPool().query("UPDATE storage_objects SET status = 'stored', provider_object_id = 'measure-' || id WHERE status = 'pending'");
      await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE public_id = $1", [created.submissionId]);
      let calls = 0;
      let largest = 0;
      const started = Date.now();
      const fetchImpl: typeof fetch = async (input, init) => {
        calls += 1;
        const body = typeof init?.body === "string" ? init.body : "";
        largest = Math.max(largest, body.length);
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
        if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
        if (url.includes("fields=sheets.properties")) {
          return Response.json({
            sheets: ["SUBMISSIONS", "VIDEO INVENTORY", "DOCUMENT INVENTORY", "DOG INVENTORY", "DOG ENTRIES", "ARCHIVE INVENTORY", "BATCH SUBMISSIONS"].map((title) => ({
              properties: { title },
            })),
          });
        }
        if (url.includes(":batchUpdate") || url.includes(":clear") || init?.method === "PUT") return Response.json({});
        if (url.includes("/values/")) return Response.json({ values: [] });
        throw new Error(url);
      };
      await syncInventoryTabs({ clientId: "c", clientSecret: "s", refreshToken: "r", sheetId: "sheet-measure" }, fetchImpl, created.submissionId);
      console.log(JSON.stringify({ videos: count, elapsedMs: Date.now() - started, calls, largestBodyBytes: largest }));
      assert.ok(calls > 0);
    }
  });
});
