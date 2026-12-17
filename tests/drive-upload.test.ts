import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createSubmissionFolder, storeDriveFile } from "../src/server/google/submit";

describe("drive folder placement", () => {
  it("creates a submission folder inside 01 - Incoming Videos and does not create a new dataset root", async () => {
    const posts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? init.body : "";
      if (url.includes("Petlens%20Dataset")) return json({ files: [{ id: "dataset-1", name: "Petlens Dataset" }] });
      if (url.includes("Incoming%20Videos")) return json({ files: [{ id: "incoming-1", name: "01 - Incoming Videos" }] });
      if (url.includes("/drive/v3/files?")) return json({ files: [] });
      if (url === "https://www.googleapis.com/drive/v3/files" && init?.method === "POST") {
        posts.push(body);
        return json({ id: "submission-folder" });
      }
      throw new Error(`Unexpected ${init?.method ?? "GET"} ${url}`);
    };
    const folderId = await createSubmissionFolder("token", "SUB-AABBCCDDEEFF", fetchImpl);
    assert.equal(folderId, "submission-folder");
    assert.equal(posts.length, 1);
    assert.match(posts[0] ?? "", /"name":"SUB-AABBCCDDEEFF"/);
    assert.match(posts[0] ?? "", /"parents":\["incoming-1"\]/);
    assert.equal((posts[0] ?? "").includes("Petlens Dataset"), false);
  });

  it("returns an error and creates nothing when 01 - Incoming Videos is missing", async () => {
    let posts = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("Petlens%20Dataset")) return json({ files: [{ id: "dataset-1", name: "Petlens Dataset" }] });
      if (init?.method === "POST") posts += 1;
      if (url.includes("/drive/v3/files?")) return json({ files: [] });
      throw new Error(`Unexpected ${url}`);
    };
    await assert.rejects(
      () => createSubmissionFolder("token", "SUB-AABBCCDDEEFF", fetchImpl),
      /01 - Incoming Videos could not be found/,
    );
    assert.equal(posts, 0);
  });
});

describe("drive upload", () => {
  it("streams a file from disk and stores a second file when the same original name is sent again", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "petlens-drive-"));
    const filePath = path.join(dir, "walk.mp4");
    const payload = Buffer.from("abc".repeat(1000));
    await writeFile(filePath, payload);
    const puts: Uint8Array[] = [];
    let storedName = "";
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? init.body : "";
      if (url === "https://www.googleapis.com/drive/v3/files" && init?.method === "POST") return json({ id: "session-folder" });
      if (url.includes("/drive/v3/files?") && init?.method !== "POST") return json({ files: [] });
      if (url.includes("uploadType=resumable")) {
        storedName = JSON.parse(body).name as string;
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
      let secondName = "";
      const retryFetch: typeof fetch = async (input, init) => {
        const url = String(input);
        const body = typeof init?.body === "string" ? init.body : "";
        if (url.includes("uploadType=resumable")) {
          secondName = JSON.parse(body).name as string;
          return new Response("{}", { status: 200, headers: { location: "https://upload.example/session-2" } });
        }
        if (url === "https://upload.example/session-2") {
          putAgain = true;
          return json({ id: "file-second" });
        }
        if (url.includes("/drive/v3/files?")) return json({ files: [{ id: "session-folder", name: "session" }] });
        if (url === "https://www.googleapis.com/drive/v3/files" && init?.method === "POST") return json({ id: "session-folder" });
        throw new Error(`Unexpected retry ${init?.method ?? "GET"} ${url}`);
      };
      const again = await storeDriveFile("token", "folder", "session/walk.mp4", filePath, "video/mp4", retryFetch);
      assert.equal(again, "file-second");
      assert.equal(putAgain, true);
      assert.notEqual(secondName, storedName);
      assert.match(secondName, /walk\.mp4$/);
      assert.match(storedName, /walk\.mp4$/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("resumes a disk upload after a dropped chunk instead of starting over", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "petlens-drive-resume-"));
    const filePath = path.join(dir, "long.mp4");
    const payload = Buffer.alloc(256 * 1024 + 8, 7);
    await writeFile(filePath, payload);
    const bodies: Uint8Array[] = [];
    let uploads = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = init?.headers as Record<string, string> | undefined;
      const contentRange = headers?.["content-range"] ?? "";
      if (url.includes("uploadType=resumable")) {
        return new Response("{}", { status: 200, headers: { location: "https://upload.example/resume" } });
      }
      if (url.includes("/drive/v3/files?")) return json({ files: [] });
      if (url === "https://www.googleapis.com/drive/v3/files" && init?.method === "POST") return json({ id: "folder" });
      if (url === "https://upload.example/resume" && contentRange.startsWith("bytes */")) {
        return new Response(null, { status: 308, headers: { range: "bytes=0-262143" } });
      }
      if (url === "https://upload.example/resume") {
        uploads += 1;
        bodies.push(await readBody(init?.body));
        if (uploads === 1) return new Response(null, { status: 308, headers: { range: "bytes=0-262143" } });
        if (uploads === 2) return new Response("no", { status: 500 });
        return json({ id: "file-resumed" });
      }
      throw new Error(`Unexpected ${init?.method ?? "GET"} ${url}`);
    };
    try {
      const created = await storeDriveFile("token", "folder", "session/long.mp4", filePath, "video/mp4", fetchImpl);
      assert.equal(created, "file-resumed");
      assert.equal(uploads, 3);
      assert.equal(bodies[0]?.byteLength, 256 * 1024);
      assert.equal(bodies[1]?.byteLength, 8);
      assert.equal(bodies[2]?.byteLength, 8);
      assert.equal(Buffer.compare(Buffer.concat([Buffer.from(bodies[0] ?? []), Buffer.from(bodies[2] ?? [])]), payload), 0);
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
