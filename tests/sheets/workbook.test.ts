import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OBSERVED_WORKBOOK_HEADERS, syncObservedWorkbook } from "../../src/server/google/workbook-tabs";
import { resetDatabase, sampleSubmission } from "../helpers/db";

const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", sheetId: "sheet" };

describe("observed workbook tabs", () => {
  it("updates owner rows by submission id and keeps a row it does not own", async () => {
    await resetDatabase();
    const created = await sampleSubmission("workbook");
    const { getPool } = await import("../../src/server/db/pool");
    await getPool().query("UPDATE submissions SET intake_status = 'finalized' WHERE public_id = $1", [created.submissionId]);
    const puts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? init.body : "";
      if (url.includes("fields=sheets.properties")) {
        return Response.json({
          sheets: [
            { properties: { title: "OWNER DATA" } },
            { properties: { title: "DOG DATA" } },
            { properties: { title: "CONSENT" } },
            { properties: { title: "RESPONSES" } },
          ],
        });
      }
      if (url.includes("OWNER%20DATA") && init?.method !== "PUT") {
        return Response.json({ values: [OBSERVED_WORKBOOK_HEADERS["OWNER DATA"], ["FORM-OWNER", "Existing Person", "existing@example.com", "2020-01-01"]] });
      }
      if (url.includes("DOG%20DATA") && init?.method !== "PUT") return Response.json({ values: [OBSERVED_WORKBOOK_HEADERS["DOG DATA"]] });
      if (url.includes("CONSENT") && !url.includes("RESPONSES") && init?.method !== "PUT") {
        return Response.json({ values: [OBSERVED_WORKBOOK_HEADERS.CONSENT] });
      }
      if (url.includes(":batchUpdate")) return Response.json({});
      if (init?.method === "PUT") {
        puts.push(body);
        return Response.json({});
      }
      if (url.includes("/values/")) return Response.json({ values: [] });
      throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
    };
    await syncObservedWorkbook(config, "token", fetchImpl);
    const owner = puts.map((body) => JSON.parse(body) as { values: string[][] }).find((body) => body.values[0]?.[0] === "Owner ID");
    assert.ok(owner);
    assert.equal(owner.values.some((row) => row[0] === "FORM-OWNER" && row[1] === "Existing Person"), true);
    assert.equal(owner.values.some((row) => row[0] === created.submissionId), true);
    assert.equal(puts.some((body) => body.includes("RESPONSES")), false);
    const consent = puts.map((body) => JSON.parse(body) as { values: string[][] }).find((body) => body.values[0]?.[0] === "Submission ID");
    const consentRow = consent?.values.find((row) => row[0] === created.submissionId);
    assert.ok(consentRow);
    assert.equal(consentRow[4], "placeholder-not-for-production");
    assert.deepEqual(consentRow.slice(5, 10), ["not_provided", "not_provided", "not_provided", "not_provided", "not_provided"]);
  });

  it("does not write OWNER DATA when its header is different", async () => {
    await resetDatabase();
    const puts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("fields=sheets.properties")) return Response.json({ sheets: [{ properties: { title: "OWNER DATA" } }] });
      if (url.includes("OWNER%20DATA") && init?.method !== "PUT") return Response.json({ values: [["Legacy owner column"]] });
      if (init?.method === "PUT") {
        puts.push(String(init.body));
        return Response.json({});
      }
      if (url.includes(":batchUpdate") || url.includes("/values/")) return Response.json({ values: [] });
      throw new Error(url);
    };
    await assert.rejects(() => syncObservedWorkbook(config, "token", fetchImpl), /OWNER DATA already has a different header/);
    assert.equal(puts.length, 0);
  });
});
