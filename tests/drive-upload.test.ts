import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { storeDriveFile } from "../src/server/google/submit";

describe("drive upload", () => {
  it("streams a file from disk and does not upload again when Drive already has that name", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "petlens-drive-"));
    const filePath = path.join(dir, "walk.mp4");
    const payload = Buffer.from("abc".repeat(1000));
    await writeFile(filePath, payload);
    const puts: Uint8Array[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === "https://www.googleapis.com/drive/v3/files" && init?.method === "POST") return json({ id: "session-folder" });
      if (url.includes("/drive/v3/files?") && init?.method !== "POST") return json({ files: [] });
      if (url.includes("uploadType=resumable")) {
        return new Response("{}", { status: 200, headers: { location: "https://upload.example/session" } });
      }
      if (url === "https://upload.example/session") {
        puts.push(await readBody(init?.body));
        return json({ id: "file-new" });
      }
      throw new Error(`Unexpected ${url}`);
    };
    try {
      const created = await storeDriveFile("token", "folder", "session/walk.mp4", filePath, "video/mp4", fetchImpl);
      assert.equal(created, "file-new");
      assert.equal(Buffer.compare(Buffer.from(puts[0] ?? []), payload), 0);

      let putAgain = false;
      const retryFetch: typeof fetch = async (input, init) => {
        const url = String(input);
        if (url.includes("uploadType=resumable") || url === "https://upload.example/session") {
          putAgain = true;
          return json({ id: "duplicate" });
        }
        if (url.includes("mimeType!")) {
          return json({ files: [{ id: "file-new", name: "walk.mp4" }] });
        }
        if (url.includes("/drive/v3/files?")) return json({ files: [{ id: "session-folder", name: "session" }] });
        throw new Error(`Unexpected retry ${init?.method ?? "GET"} ${url}`);
      };
      const again = await storeDriveFile("token", "folder", "session/walk.mp4", filePath, "video/mp4", retryFetch);
      assert.equal(again, "file-new");
      assert.equal(putAgain, false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

async function readBody(body: BodyInit | null | undefined) {
  if (!body || typeof body === "string") return new Uint8Array();
  if (body instanceof Uint8Array) return body;
  if (typeof (body as ReadableStream).getReader === "function") {
    const reader = (body as ReadableStream<Uint8Array>).getReader();
    const chunks: Uint8Array[] = [];
    while (true) {
      const step = await reader.read();
      if (step.done) break;
      chunks.push(step.value);
    }
    const size = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    const joined = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      joined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return joined;
  }
  throw new Error("Upload body was not a stream.");
}
