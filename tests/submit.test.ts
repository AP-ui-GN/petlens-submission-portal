import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { connectionCheck, isSavedSubmission, NOT_CONNECTED_MESSAGE, PROTECTED_TABS, SUBMISSION_TAB } from "../src/server/google/config";
import { submitResearchData } from "../src/server/google/submit";
import { DRIVE, disposableFolderResponse, useDisposableDriveEnv } from "./helpers/drive-env";
import { videoFileError } from "../src/lib/research-files";

const config = {
  clientId: "client",
  clientSecret: "secret",
  refreshToken: "refresh",
  sheetId: "sheet123",
};

describe("submission gate", () => {
  it("blocks submit when Google credentials are missing and does not invent an id", () => {
    const result = connectionCheck({} as NodeJS.ProcessEnv);
    assert.equal(result.status, 503);
    assert.equal(result.body.saved, false);
    assert.equal(result.body.connected, false);
    assert.equal("message" in result.body ? result.body.message : "", NOT_CONNECTED_MESSAGE);
    assert.equal(isSavedSubmission(result.body), false);
    assert.equal("submissionId" in result.body, false);
  });

  it("treats a local drive skip as connected and unsaved", () => {
    const result = connectionCheck({ PETLENS_SKIP_DRIVE: "1" } as unknown as NodeJS.ProcessEnv);
    assert.equal(result.status, 200);
    assert.equal(result.body.connected, true);
    assert.equal(result.body.saved, false);
  });

  it("does not treat a credential check as a saved submission", () => {
    const result = connectionCheck({
      ...process.env,
      GOOGLE_OAUTH_CLIENT_ID: "client",
      GOOGLE_OAUTH_CLIENT_SECRET: "secret",
      GOOGLE_OAUTH_REFRESH_TOKEN: "refresh",
      GOOGLE_SHEET_ID: "sheet123",
    });
    assert.equal(result.body.saved, false);
    assert.equal(isSavedSubmission(result.body), false);
  });
});

describe("google submit path", () => {
  it("appends one row after Drive stores the files and does not write protected tabs", async () => {
    const restore = useDisposableDriveEnv();
    const calls: { url: string; body?: string }[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : undefined;
      calls.push({ url, body });
      if (url.includes("oauth2.googleapis.com/token")) {
        assert.equal(body?.includes("grant_type=refresh_token"), true);
        assert.equal(body?.includes("password"), false);
        return json({ access_token: "token" });
      }
      if (decodeURIComponent(url).includes("Petlens")) throw new Error("name lookup");
      const folder = disposableFolderResponse(url);
      if (folder) return folder;
      if (url.startsWith("https://www.googleapis.com/drive/v3/files?")) return json({ files: [] });
      if (url === "https://www.googleapis.com/drive/v3/files") {
        assert.match(body ?? "", new RegExp(`"parents":\\["${DRIVE.incoming}"\\]`));
        return json({ id: "folder1" });
      }
      if (url.includes("uploadType=resumable")) {
        return new Response("{}", { status: 200, headers: { location: "https://upload.example/session" } });
      }
      if (url === "https://upload.example/session") return json({ id: "file1" });
      if (url.includes("?fields=sheets.properties.title")) {
        return json({ sheets: [{ properties: { title: "OWNER DATA" } }, { properties: { title: "DOG DATA" } }] });
      }
      if (url.includes(":batchUpdate")) {
        assert.equal(body?.includes(SUBMISSION_TAB), true);
        for (const tab of PROTECTED_TABS) assert.equal(body?.includes(`"title":"${tab}"`), false);
        return json({});
      }
      if (url.includes("values/") && !url.includes(":append") && init?.method !== "POST") return json({});
      if (url.includes(":append")) return json({ updates: { updatedRows: 1 } });
      throw new Error(`Unexpected ${url}`);
    };

    const dir = await mkdtemp(path.join(tmpdir(), "petlens-submit-"));
    const filePath = path.join(dir, "walk.mp4");
    await writeFile(filePath, Buffer.from([1, 2]));
    const saved = await submitResearchData({
      config,
      record: {
        fullName: "Ruth Chen",
        email: "r.chen@northbank.edu",
        organizationName: "Northbank",
        fieldOfResearch: "Gait",
        researchDetails: "",
        notes: "Week 12",
      },
      videos: [{ name: "walk.mp4", type: "video/mp4", path: filePath }],
      documents: [],
      fetchImpl,
      now: new Date("2026-03-18T00:00:00.000Z"),
      submissionId: "SUB-TEST",
    });
    await rm(dir, { recursive: true, force: true });

    assert.equal(saved.submissionId, "SUB-TEST");
    assert.equal(saved.folderId, "folder1");
    assert.equal(saved.fileIds.length, 1);
    const appended = calls.filter((call) => call.url.includes(":append")).map((call) => call.body ?? "");
    assert.equal(appended.length, 2);
    assert.match(appended[1], /SUB-TEST/);
    assert.match(appended[1], /folder:folder1/);
    assert.doesNotMatch(appended[1], /https:\/\/drive\.google\.com/);
    assert.equal(videoFileError("clip.mp4", 10), null);
    assert.equal(videoFileError("notes.pdf", 10)?.includes("MP4"), true);
    restore();
  });

  it("does not return an id when the sheet append fails", async () => {
    const restore = useDisposableDriveEnv();
    const dir = await mkdtemp(path.join(tmpdir(), "petlens-submit-"));
    const filePath = path.join(dir, "walk.mp4");
    await writeFile(filePath, Buffer.from([1]));
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: "token" });
      if (decodeURIComponent(url).includes("Petlens")) throw new Error("name lookup");
      const folder = disposableFolderResponse(url);
      if (folder) return folder;
      if (url.startsWith("https://www.googleapis.com/drive/v3/files?")) return json({ files: [] });
      if (url === "https://www.googleapis.com/drive/v3/files") return json({ id: "folder1" });
      if (url.includes("uploadType=resumable")) {
        return new Response("{}", { status: 200, headers: { location: "https://upload.example/session" } });
      }
      if (url === "https://upload.example/session") return json({ id: "file1" });
      if (url.includes("fields=sheets.properties.title")) return json({ sheets: [{ properties: { title: "SUBMISSIONS" } }] });
      if (url.includes("A1")) return json({ values: [["ID"]] });
      return new Response("no", { status: 500 });
    };
    try {
      await assert.rejects(
        () =>
          submitResearchData({
            config,
            record: {
              fullName: "Ruth Chen",
              email: "r.chen@northbank.edu",
              organizationName: "Northbank",
              fieldOfResearch: "Gait",
              researchDetails: "",
              notes: "",
            },
            videos: [{ name: "walk.mp4", type: "video/mp4", path: filePath }],
            documents: [],
            fetchImpl,
            submissionId: "SUB-FAIL",
          }),
        /not record|not saved|not confirm/i,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
      restore();
    }
  });
});

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}
