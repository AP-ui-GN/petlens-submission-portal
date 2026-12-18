import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prepareDriveTree } from "../../src/server/services/submissions";
import { resetDatabase, sampleSubmission } from "../helpers/db";
import { DRIVE, disposableFolderResponse, useDisposableDriveEnv } from "../helpers/drive-env";

const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", sheetId: "sheet-test" };

describe("submission folder ownership", () => {
  it("does not upload into a Drive folder this submission does not already own", async () => {
    await resetDatabase();
    const created = await sampleSubmission("owned");
    const restore = useDisposableDriveEnv();
    let posts = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("/drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      const folder = disposableFolderResponse(url);
      if (folder) return folder;
      if (url.includes("/drive/v3/files?") && init?.method !== "POST") {
        const query = decodeURIComponent(url);
        if (query.includes(created.submissionId)) return Response.json({ files: [{ id: "taken-folder", name: created.submissionId }] });
        return Response.json({ files: [] });
      }
      if (init?.method === "POST") posts += 1;
      throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
    };
    try {
      await assert.rejects(
        () => prepareDriveTree(config, created.submissionId, fetchImpl),
        /already exists/,
      );
      assert.equal(posts, 0);
    } finally {
      restore();
    }
  });

  it("creates a new submission folder under the configured incoming folder", async () => {
    await resetDatabase();
    const created = await sampleSubmission("new-folder");
    const restore = useDisposableDriveEnv();
    const posts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? init.body : "";
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (url.includes("/drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
      const folder = disposableFolderResponse(url);
      if (folder) return folder;
      if (url.includes("/drive/v3/files?") && init?.method !== "POST") return Response.json({ files: [] });
      if (url === "https://www.googleapis.com/drive/v3/files" && init?.method === "POST") {
        posts.push(body);
        return Response.json({ id: `created-${posts.length}` });
      }
      throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
    };
    try {
      const tree = await prepareDriveTree(config, created.submissionId, fetchImpl);
      assert.equal(tree.rootId, "created-1");
      assert.match(posts[0] ?? "", new RegExp(`"parents":\\["${DRIVE.incoming}"\\]`));
      assert.match(posts[0] ?? "", new RegExp(`"name":"${created.submissionId}"`));
      const again = await prepareDriveTree(config, created.submissionId, async (input, init) => {
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
        if (url.includes("/drive/v3/about")) return Response.json({ user: { emailAddress: "petlens.app@gmail.com" } });
        const folder = disposableFolderResponse(url);
        if (folder) return folder;
        if (url.includes("/drive/v3/files?") && (init?.method ?? "GET") !== "POST") {
          const query = decodeURIComponent(url);
          if (query.includes(created.submissionId)) return Response.json({ files: [{ id: "created-1", name: created.submissionId }] });
          return Response.json({ files: [] });
        }
        if (init?.method === "POST") return Response.json({ id: `extra-${posts.length}` });
        throw new Error(`unexpected retry ${url}`);
      });
      assert.equal(again.rootId, "created-1");
    } finally {
      restore();
    }
  });
});
