import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listStoredFiles } from "../../src/server/storage/adapters/google-drive";

describe("drive folder pagination", () => {
  it("follows page tokens, skips duplicate ids, and retries a rate limit", async () => {
    const firstPage = Array.from({ length: 1000 }, (_, index) => ({
      id: `file-${index}`,
      name: `file-${index}.mp4`,
      mimeType: "video/mp4",
      size: "1",
    }));
    let attempts = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("pageToken=empty")) return Response.json({ files: [], nextPageToken: "last" });
      if (url.includes("pageToken=last")) {
        return Response.json({
          files: [
            { id: "file-0", name: "file-0.mp4", mimeType: "video/mp4", size: "1" },
            { id: "file-1000", name: "file-1000.mp4", mimeType: "video/mp4", size: "1" },
          ],
        });
      }
      attempts += 1;
      if (attempts === 1) return new Response("slow", { status: 429 });
      return Response.json({ files: firstPage, nextPageToken: "empty" });
    };
    const files = await listStoredFiles("token", "folder-1", fetchImpl);
    assert.equal(files.length, 1001);
    assert.equal(new Set(files.map((file) => file.id)).size, 1001);
    assert.equal(attempts, 2);
  });

  it("stops when Drive keeps returning a new page token", async () => {
    let pages = 0;
    const fetchImpl: typeof fetch = async (input) => {
      pages += 1;
      const url = String(input);
      const current = new URL(url).searchParams.get("pageToken") ?? "start";
      return Response.json({
        files: [{ id: `file-${current}`, name: `${current}.mp4`, mimeType: "video/mp4", size: "1" }],
        nextPageToken: `page-${pages}`,
      });
    };
    await assert.rejects(() => listStoredFiles("token", "folder-1", fetchImpl), /too many pages/);
    assert.equal(pages, 20);
  });
});
