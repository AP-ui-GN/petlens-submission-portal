import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runDisposablePreflight } from "../../src/server/google/disposable-preflight";

const env = {
  PETLENS_DISPOSABLE_GOOGLE: "1",
  GOOGLE_OAUTH_CLIENT_ID: "client",
  GOOGLE_OAUTH_CLIENT_SECRET: "secret",
  GOOGLE_OAUTH_REFRESH_TOKEN: "refresh",
  GOOGLE_SHEET_ID: "sheet-disposable",
  GOOGLE_DATASET_ROOT_FOLDER_ID: "root",
  GOOGLE_INCOMING_FOLDER_ID: "in",
  GOOGLE_APPROVED_FOLDER_ID: "ok",
  GOOGLE_REJECTED_FOLDER_ID: "no",
} as unknown as NodeJS.ProcessEnv;

describe("disposable Google preflight", () => {
  it("refuses to run when disposable mode is off and makes no Google call", async () => {
    let calls = 0;
    await assert.rejects(
      () => runDisposablePreflight(async () => {
        calls += 1;
        return Response.json({});
      }, { ...env, PETLENS_DISPOSABLE_GOOGLE: "" }),
      /not enabled/,
    );
    assert.equal(calls, 0);
  });

  it("refuses incomplete disposable ids before any Google call", async () => {
    let calls = 0;
    await assert.rejects(
      () => runDisposablePreflight(async () => {
        calls += 1;
        return Response.json({});
      }, { ...env, GOOGLE_REJECTED_FOLDER_ID: "" }),
      /incomplete/,
    );
    assert.equal(calls, 0);
  });

  it("refuses the operational dataset root and the operational workbook", async () => {
    await assert.rejects(() => runDisposablePreflight(googleFetch({ rootName: "Petlens Dataset" }), env), /not the disposable test dataset/);
    await assert.rejects(() => runDisposablePreflight(googleFetch({ sheetTitle: "Data - PETLENS FORM" }), env), /not the disposable test sheet/);
  });

  it("refuses a child folder outside the disposable root and a folder the account cannot edit", async () => {
    await assert.rejects(() => runDisposablePreflight(googleFetch({ incomingParent: "other" }), env), /outside the configured root|could not be verified/);
    await assert.rejects(() => runDisposablePreflight(googleFetch({ canEdit: false }), env), /cannot edit/);
  });

  it("accepts the disposable tree and reports missing tabs without writing", async () => {
    const writes: string[] = [];
    const result = await runDisposablePreflight(googleFetch({ writes }), env);
    assert.equal(result.account, "petlens.app@gmail.com");
    assert.equal(result.spreadsheetTitle, "PetLens Disposable Test Sheet");
    assert.equal(result.missingTabs.includes("VIDEO INVENTORY"), true);
    assert.deepEqual(writes, []);
  });
});

function googleFetch(options: {
  rootName?: string;
  sheetTitle?: string;
  incomingParent?: string;
  canEdit?: boolean;
  writes?: string[];
}): typeof fetch {
  const folders: Record<string, { name: string; parents: string[] }> = {
    root: { name: options.rootName ?? "PetLens Disposable Test Dataset", parents: [] },
    in: { name: "01 - Incoming Videos", parents: [options.incomingParent ?? "root"] },
    ok: { name: "02 - Approved Videos", parents: ["root"] },
    no: { name: "03 - Rejected Videos", parents: ["root"] },
  };
  return async (input, init) => {
    const url = String(input);
    if (init?.method && init.method !== "GET" && !url.includes("oauth2.googleapis.com/token")) {
      options.writes?.push(`${init.method} ${url}`);
    }
    if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
    if (url.includes("drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
    const folder = url.match(/drive\/v3\/files\/([^?]+)/);
    if (folder) {
      const id = decodeURIComponent(folder[1] ?? "");
      const meta = folders[id];
      if (!meta) return new Response("missing", { status: 404 });
      return Response.json({
        id,
        name: meta.name,
        mimeType: "application/vnd.google-apps.folder",
        trashed: false,
        parents: meta.parents,
        capabilities: { canEdit: options.canEdit ?? true, canAddChildren: true },
      });
    }
    if (url.includes("spreadsheets/sheet-disposable") && !url.includes("/values/")) {
      return Response.json({
        properties: { title: options.sheetTitle ?? "PetLens Disposable Test Sheet" },
        sheets: [{ properties: { title: "Sheet1" } }],
      });
    }
    if (url.includes("/values/")) return Response.json({ values: [] });
    throw new Error(url);
  };
}
