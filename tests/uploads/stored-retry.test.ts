import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readUploadLimits } from "../../src/lib/limits";
import { uploadOneFile } from "../../src/server/submissions";
import { resetDatabase, sampleSubmission } from "../helpers/db";
import { disposableFolderResponse, useDisposableDriveEnv } from "../helpers/drive-env";

describe("stored file retry", () => {
  it("does not open a second Drive upload after the file is already stored", async () => {
    await resetDatabase();
    const restoreFolders = useDisposableDriveEnv();
    const created = await sampleSubmission("retry-stored");
    const key = crypto.randomUUID();
    const file = Buffer.from("clip-bytes");
    let resumable = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (decodeURIComponent(url).includes("Petlens")) throw new Error("name lookup");
      const folder = disposableFolderResponse(url);
      if (folder) return folder;
      if (url.includes("/drive/v3/files?") && init?.method !== "POST") {
        const query = decodeURIComponent(url);
        if (query.includes("PL-")) return Response.json({ files: [{ id: "submission-folder", name: "submission" }] });
        return Response.json({ files: [] });
      }
      if (url === "https://www.googleapis.com/drive/v3/files" && init?.method === "POST") return Response.json({ id: "folder-1" });
      if (url.includes("uploadType=resumable")) {
        resumable += 1;
        return new Response("{}", { status: 200, headers: { location: `https://upload.example/${resumable}` } });
      }
      if (url.startsWith("https://upload.example/")) return Response.json({ id: "drive-file-1" });
      throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
    };
    const limits = readUploadLimits();
    const first = await uploadOneFile({
      config: { clientId: "client", clientSecret: "secret", refreshToken: "refresh", sheetId: "sheet" },
      limits,
      fetchImpl,
      request: multipart({ submissionId: created.submissionId, uploadToken: created.uploadToken ?? "", clientFileKey: key, size: String(file.byteLength) }, "clip.mp4", file),
    });
    const second = await uploadOneFile({
      config: { clientId: "client", clientSecret: "secret", refreshToken: "refresh", sheetId: "sheet" },
      limits,
      fetchImpl,
      request: multipart({ submissionId: created.submissionId, uploadToken: created.uploadToken ?? "", clientFileKey: key, size: String(file.byteLength) }, "clip.mp4", file),
    });
    assert.equal(first.ok, true, JSON.stringify(first.files));
    assert.equal(second.ok, true, JSON.stringify(second.files));
    assert.equal(first.files[0]?.fileId, "drive-file-1");
    assert.equal(second.files[0]?.fileId, "drive-file-1");
    await assert.rejects(
      () =>
        uploadOneFile({
          config: { clientId: "client", clientSecret: "secret", refreshToken: "refresh", sheetId: "sheet" },
          limits,
          fetchImpl,
          request: multipart(
            { submissionId: created.submissionId, uploadToken: created.uploadToken ?? "", clientFileKey: key, size: String(file.byteLength) },
            "clip.mp4",
            Buffer.from("other-byte"),
          ),
        }),
      /different bytes/,
    );
    assert.equal(resumable, 1);
    restoreFolders();
  });
});

function multipart(fields: Record<string, string>, filename: string, file: Buffer) {
  const boundary = "----storedretry";
  const chunks: Uint8Array[] = [Buffer.from(Object.entries(fields).map(([key, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`).join(""))];
  chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`));
  chunks.push(new Uint8Array(file));
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return new Request("http://localhost/api/submissions", {
    method: "POST",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}`, origin: "http://localhost", host: "localhost" },
    body: Buffer.concat(chunks),
  });
}
