import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readGoogleConfig } from "../../src/server/google/config";
import { assertManagedTab, upsertSubmissionRow } from "../../src/server/google/submit";
import { FORM_EXPORT_TAB, syncObservedWorkbook } from "../../src/server/google/workbook-tabs";
import { GoogleDriveStorage } from "../../src/server/storage/adapters/google-drive";
import {
  findIncomingVideosFolder,
  readDriveFolderConfig,
  reviewDestinationFolder,
} from "../../src/server/storage/drive-folders";
import { resetDatabase } from "../helpers/db";

const DISPOSABLE = { root: "d-root", incoming: "d-in", approved: "d-ok", rejected: "d-no" };
const PRODUCTION = { root: "p-root", incoming: "p-in", approved: "p-ok", rejected: "p-no" };

const HIERARCHY: Record<string, { parents: string[]; trashed?: boolean; mimeType?: string }> = {
  "d-root": { parents: [] },
  "d-in": { parents: ["d-root"] },
  "d-ok": { parents: ["d-root"] },
  "d-no": { parents: ["d-root"] },
  "d-nested": { parents: ["d-in"] },
  "p-root": { parents: [] },
  "p-in": { parents: ["p-root"] },
  "p-ok": { parents: ["p-root"] },
  "p-no": { parents: ["p-root"] },
  shared: { parents: ["d-root", "p-root"] },
  trashed: { parents: ["d-root"], trashed: true },
  "not-a-folder": { parents: ["d-root"], mimeType: "text/plain" },
};

describe("Drive folder isolation", () => {
  it("accepts a disposable root and the child folders under it", async () => {
    const urls: string[] = [];
    const incoming = await findIncomingVideosFolder("token", recordingFetch(urls), folderEnv(DISPOSABLE));
    const approved = await reviewDestinationFolder("token", "approved", recordingFetch(urls), folderEnv(DISPOSABLE));
    const rejected = await reviewDestinationFolder("token", "rejected", recordingFetch(urls), folderEnv(DISPOSABLE));
    assert.equal(incoming, DISPOSABLE.incoming);
    assert.equal(approved, DISPOSABLE.approved);
    assert.equal(rejected, DISPOSABLE.rejected);
    assert.equal(urls.some((url) => url.includes("q=")), false);
    assert.equal(urls.some((url) => decodeURIComponent(url).includes("Petlens")), false);
  });

  it("accepts a folder nested under the disposable root and rejects the root itself", async () => {
    const nested = { ...folderEnv(DISPOSABLE), GOOGLE_INCOMING_FOLDER_ID: "d-nested" };
    assert.equal(await findIncomingVideosFolder("token", recordingFetch(), nested), "d-nested");
    await assert.rejects(
      () => findIncomingVideosFolder("token", recordingFetch(), { ...folderEnv(DISPOSABLE), GOOGLE_INCOMING_FOLDER_ID: DISPOSABLE.root }),
      /outside the configured root/,
    );
  });

  it("rejects an incoming folder outside the configured root", async () => {
    const urls: string[] = [];
    await assert.rejects(
      () => findIncomingVideosFolder("token", recordingFetch(urls), { ...folderEnv(DISPOSABLE), GOOGLE_INCOMING_FOLDER_ID: PRODUCTION.incoming }),
      /outside the configured root/,
    );
    assert.equal(urls.some((url) => url.includes("q=")), false);
  });

  it("rejects approved and rejected folders outside the configured root, including a folder with two parents", async () => {
    await assert.rejects(
      () => reviewDestinationFolder("token", "approved", recordingFetch(), { ...folderEnv(DISPOSABLE), GOOGLE_APPROVED_FOLDER_ID: PRODUCTION.approved }),
      /outside the configured root/,
    );
    await assert.rejects(
      () => reviewDestinationFolder("token", "rejected", recordingFetch(), { ...folderEnv(DISPOSABLE), GOOGLE_REJECTED_FOLDER_ID: PRODUCTION.rejected }),
      /outside the configured root/,
    );
    await assert.rejects(
      () => reviewDestinationFolder("token", "approved", recordingFetch(), { ...folderEnv(DISPOSABLE), GOOGLE_APPROVED_FOLDER_ID: "shared" }),
      /outside the configured root/,
    );
  });

  it("fails closed for a missing, trashed, or non-folder id and does not search by name", async () => {
    const urls: string[] = [];
    await assert.rejects(
      () => findIncomingVideosFolder("token", recordingFetch(urls), { ...folderEnv(DISPOSABLE), GOOGLE_INCOMING_FOLDER_ID: "missing-folder" }),
      /could not be verified/,
    );
    await assert.rejects(
      () => findIncomingVideosFolder("token", recordingFetch(urls), { ...folderEnv(DISPOSABLE), GOOGLE_INCOMING_FOLDER_ID: "trashed" }),
      /could not be verified/,
    );
    await assert.rejects(
      () => findIncomingVideosFolder("token", recordingFetch(urls), { ...folderEnv(DISPOSABLE), GOOGLE_INCOMING_FOLDER_ID: "not-a-folder" }),
      /could not be verified/,
    );
    await assert.rejects(() => findIncomingVideosFolder("token", recordingFetch(urls), {} as unknown as NodeJS.ProcessEnv), /not configured/);
    assert.equal(readDriveFolderConfig({ GOOGLE_INCOMING_FOLDER_ID: "only-incoming" } as unknown as NodeJS.ProcessEnv), null);
    assert.equal(urls.some((url) => decodeURIComponent(url).includes("Petlens")), false);
    assert.equal(urls.some((url) => url.includes("q=")), false);
  });

  it("does not fall back from a missing test configuration to production folder ids", async () => {
    const urls: string[] = [];
    const restore = setProcessEnv(folderEnv(PRODUCTION));
    try {
      await assert.rejects(() => findIncomingVideosFolder("token", recordingFetch(urls), {} as unknown as NodeJS.ProcessEnv), /not configured/);
      await assert.rejects(
        () =>
          findIncomingVideosFolder(
            "token",
            recordingFetch(urls),
            { GOOGLE_INCOMING_FOLDER_ID: PRODUCTION.incoming } as unknown as NodeJS.ProcessEnv,
          ),
        /not configured/,
      );
      assert.equal(urls.length, 0);
      const disposable = await findIncomingVideosFolder("token", recordingFetch(urls), folderEnv(DISPOSABLE));
      assert.equal(disposable, DISPOSABLE.incoming);
      const production = await findIncomingVideosFolder("token", recordingFetch(), folderEnv(PRODUCTION));
      assert.equal(production, PRODUCTION.incoming);
    } finally {
      restore();
    }
  });

  it("refuses to move a file into a folder outside the configured root", async () => {
    const restore = setProcessEnv(folderEnv(DISPOSABLE));
    let patches = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (decodeURIComponent(url).includes("Petlens")) throw new Error("name lookup");
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      const folder = folderGet(url);
      if (folder) return folder;
      if (url.includes("fields=parents")) return Response.json({ parents: ["d-in"] });
      if (init?.method === "PATCH") {
        patches += 1;
        return Response.json({ id: "file-1" });
      }
      throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
    };
    const storage = new GoogleDriveStorage(
      { clientId: "client", clientSecret: "secret", refreshToken: "refresh", sheetId: "sheet-disposable" },
      fetchImpl,
    );
    try {
      await assert.rejects(
        () => storage.move({ provider: "gdrive", id: "file-1" }, { provider: "gdrive", id: PRODUCTION.approved }),
        /outside the configured root/,
      );
      assert.equal(patches, 0);
      await storage.move({ provider: "gdrive", id: "file-1" }, { provider: "gdrive", id: DISPOSABLE.approved });
      assert.equal(patches, 1);
    } finally {
      restore();
    }
  });
});

describe("spreadsheet isolation", () => {
  it("uses only the spreadsheet id on the config it was given", async () => {
    const disposable = readGoogleConfig(sheetEnv("sheet-disposable"));
    const production = readGoogleConfig(sheetEnv("sheet-production"));
    assert.equal(disposable?.sheetId, "sheet-disposable");
    assert.equal(production?.sheetId, "sheet-production");
    const restore = setProcessEnv(sheetEnv("sheet-production"));
    try {
      assert.equal(readGoogleConfig(sheetEnv("")), null);
      assert.deepEqual(readGoogleConfig({ ...sheetEnv("sheet-disposable"), GOOGLE_OTHER_SHEET_ID: "sheet-production" }), {
        clientId: "client",
        clientSecret: "secret",
        refreshToken: "refresh",
        sheetId: "sheet-disposable",
      });
      const urls: string[] = [];
      await upsertSubmissionRow("token", "sheet-disposable", ["PL-TEST"], sheetFetch(urls));
      assert.equal(urls.length > 0, true);
      assert.equal(urls.every((url) => url.includes("/spreadsheets/sheet-disposable")), true);
      assert.equal(urls.some((url) => url.includes("sheet-production")), false);
      assert.equal(urls.some((url) => url.includes(FORM_EXPORT_TAB)), false);
    } finally {
      restore();
    }
  });

  it("keeps RESPONSES unread and refuses a mismatched OWNER DATA header on the disposable spreadsheet", async () => {
    await resetDatabase();
    assert.throws(() => assertManagedTab("RESPONSES"), /not written/);
    assert.throws(() => assertManagedTab("OWNER DATA"), /not written/);
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("RESPONSES") || url.includes("sheet-production")) throw new Error(`unexpected ${url}`);
      if (url.includes("fields=sheets.properties.title")) {
        return Response.json({ sheets: [{ properties: { title: "RESPONSES" } }, { properties: { title: "OWNER DATA" } }] });
      }
      if (url.includes("OWNER%20DATA") && init?.method !== "PUT") return Response.json({ values: [["Wrong header"]] });
      throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
    };
    await assert.rejects(
      () => syncObservedWorkbook(readGoogleConfig(sheetEnv("sheet-disposable"))!, "token", fetchImpl),
      /OWNER DATA already has a different header/,
    );
    assert.equal(urls.every((url) => url.includes("sheet-disposable")), true);
    assert.equal(urls.some((url) => url.includes("RESPONSES")), false);
  });

  it("creates BATCH SUBMISSIONS only on the configured spreadsheet and does not read RESPONSES", async () => {
    await resetDatabase();
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("RESPONSES") || url.includes("sheet-production")) throw new Error(`unexpected ${url}`);
      if (url.includes("fields=sheets.properties.title")) return Response.json({ sheets: [{ properties: { title: "RESPONSES" } }] });
      if (url.includes(":batchUpdate")) return Response.json({});
      if (url.includes("BATCH%20SUBMISSIONS") && init?.method !== "PUT") return Response.json({ values: [] });
      if (init?.method === "PUT") return Response.json({});
      throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
    };
    await syncObservedWorkbook(readGoogleConfig(sheetEnv("sheet-disposable"))!, "token", fetchImpl);
    assert.equal(urls.some((url) => url.includes(":batchUpdate") && url.includes("sheet-disposable")), true);
    assert.equal(urls.some((url) => url.includes("BATCH%20SUBMISSIONS")), true);
    assert.equal(urls.some((url) => url.includes("RESPONSES")), false);
  });
});

function folderEnv(ids: { root: string; incoming: string; approved: string; rejected: string }): NodeJS.ProcessEnv {
  return {
    GOOGLE_DATASET_ROOT_FOLDER_ID: ids.root,
    GOOGLE_INCOMING_FOLDER_ID: ids.incoming,
    GOOGLE_APPROVED_FOLDER_ID: ids.approved,
    GOOGLE_REJECTED_FOLDER_ID: ids.rejected,
  } as unknown as NodeJS.ProcessEnv;
}

function sheetEnv(sheetId: string): NodeJS.ProcessEnv {
  return {
    GOOGLE_OAUTH_CLIENT_ID: "client",
    GOOGLE_OAUTH_CLIENT_SECRET: "secret",
    GOOGLE_OAUTH_REFRESH_TOKEN: "refresh",
    GOOGLE_SHEET_ID: sheetId,
  } as unknown as NodeJS.ProcessEnv;
}

function recordingFetch(urls: string[] = []): typeof fetch {
  return async (input) => {
    const url = String(input);
    urls.push(url);
    if (decodeURIComponent(url).includes("Petlens")) throw new Error("name lookup");
    const response = folderGet(url);
    if (response) return response;
    return new Response("missing", { status: 404 });
  };
}

function folderGet(url: string) {
  const match = url.match(/\/drive\/v3\/files\/([^?]+)\?fields=id,mimeType,trashed,parents/);
  if (!match) return null;
  const id = decodeURIComponent(match[1] ?? "");
  const folder = HIERARCHY[id];
  if (!folder) return null;
  return Response.json({
    id,
    mimeType: folder.mimeType ?? "application/vnd.google-apps.folder",
    trashed: folder.trashed ?? false,
    parents: folder.parents,
  });
}

function sheetFetch(urls: string[]): typeof fetch {
  return async (input, init) => {
    const url = String(input);
    urls.push(url);
    if (url.includes("sheet-production") || url.includes("RESPONSES")) throw new Error(`unexpected ${url}`);
    if (url.includes("fields=sheets.properties.title")) return Response.json({ sheets: [{ properties: { title: "SUBMISSIONS" } }] });
    if (url.includes("!A1") && init?.method !== "PUT") return Response.json({ values: [["ID"]] });
    if (url.includes("!A:A") || url.includes("!A%3AA")) return Response.json({ values: [["ID"]] });
    if (url.includes(":append")) return Response.json({ updates: { updatedRows: 1 } });
    throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
  };
}

function setProcessEnv(env: NodeJS.ProcessEnv) {
  const previous = new Map<string, string | undefined>();
  for (const [name, value] of Object.entries(env)) {
    previous.set(name, process.env[name]);
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  return () => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
}
