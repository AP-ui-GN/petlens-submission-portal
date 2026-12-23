import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ensureSheetRows } from "../../src/server/google/sheet-grid";

describe("sheet grid growth", () => {
  it("adds rows before a write that would pass the default 1000-row grid", async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = decodeURIComponent(String(input));
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("fields=sheets.properties")) {
        return Response.json({
          sheets: [{ properties: { sheetId: 17, title: "VIDEO INVENTORY", gridProperties: { rowCount: 1000 } } }],
        });
      }
      if (url.includes(":batchUpdate") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { requests: { appendDimension?: { length: number } }[] };
        assert.equal(body.requests[0]?.appendDimension?.length, 5);
        return Response.json({});
      }
      throw new Error(url);
    };
    await ensureSheetRows("token", "sheet", "VIDEO INVENTORY", 1005, fetchImpl);
    assert.equal(calls.some((call) => call.includes(":batchUpdate")), true);
  });

  it("does not grow a sheet that already has enough rows", async () => {
    let updates = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = decodeURIComponent(String(input));
      if (url.includes("fields=sheets.properties")) {
        return Response.json({
          sheets: [{ properties: { sheetId: 17, title: "VIDEO INVENTORY", gridProperties: { rowCount: 1000 } } }],
        });
      }
      if (url.includes(":batchUpdate")) updates += 1;
      throw new Error(`${init?.method ?? "GET"} ${url}`);
    };
    await ensureSheetRows("token", "sheet", "VIDEO INVENTORY", 1000, fetchImpl);
    assert.equal(updates, 0);
  });

  it("adds columns before a write that would pass the default 26-column grid", async () => {
    let added = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = decodeURIComponent(String(input));
      if (url.includes("fields=sheets.properties")) {
        return Response.json({
          sheets: [{ properties: { sheetId: 17, title: "VIDEO INVENTORY", gridProperties: { rowCount: 1000, columnCount: 26 } } }],
        });
      }
      if (url.includes(":batchUpdate") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { requests: { appendDimension?: { dimension: string; length: number } }[] };
        assert.equal(body.requests[0]?.appendDimension?.dimension, "COLUMNS");
        added = body.requests[0]?.appendDimension?.length ?? 0;
        return Response.json({});
      }
      throw new Error(url);
    };
    await ensureSheetRows("token", "sheet", "VIDEO INVENTORY", 10, fetchImpl, 37);
    assert.equal(added, 11);
  });
});
