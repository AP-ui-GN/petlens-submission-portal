import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zipSync } from "fflate";
import { readUploadLimits } from "../../src/lib/limits";
import { getPool } from "../../src/server/db/pool";
import { extractStoredArchive, uploadOneFile } from "../../src/server/submissions";
import { entryClientKeys } from "../../src/server/uploads/zip-identity";
import { resetDatabase, sampleSubmission } from "../helpers/db";
import { disposableFolderResponse, useDisposableDriveEnv } from "../helpers/drive-env";

describe("archive retry", () => {
  it("keeps the archive bytes until extraction finishes, then can read them back from Drive", async () => {
    await resetDatabase();
    const restoreFolders = useDisposableDriveEnv();
    try {
      const created = await sampleSubmission("archive-retry");
      const zipKey = crypto.randomUUID();
      const zip = Buffer.from(zipSync({ "a.mp4": Buffer.from("aaaa-video"), "b.mp4": Buffer.from("bbbb-video") }));
      const keys = entryClientKeys(zipKey, ["a.mp4", "b.mp4"], [
        { name: "a.mp4", clientFileKey: crypto.randomUUID() },
        { name: "b.mp4", clientFileKey: crypto.randomUUID() },
      ]);
      let resumable = 0;
      let completedPuts = 0;
      let failVideoB = true;
      const fetchImpl: typeof fetch = async (input, init) => {
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
        if (url.includes("alt=media")) return new Response(zip);
        if (decodeURIComponent(url).includes("Petlens")) throw new Error("name lookup");
        const folder = disposableFolderResponse(url);
        if (folder) return folder;
        if (url.includes("/drive/v3/files?") && init?.method !== "POST") {
          const query = decodeURIComponent(url);
          if (query.includes("PL-")) return Response.json({ files: [{ id: "submission-folder", name: "submission" }] });
          return Response.json({ files: [] });
        }
        if (url === "https://www.googleapis.com/drive/v3/files" && init?.method === "POST") return Response.json({ id: `folder-${resumable + 1}` });
        if (url.includes("uploadType=resumable")) {
          resumable += 1;
          return new Response("{}", { status: 200, headers: { location: `https://upload.example/${resumable}` } });
        }
        if (url.startsWith("https://upload.example/")) {
          if (failVideoB && completedPuts >= 2) return new Response("no", { status: 500 });
          completedPuts += 1;
          return Response.json({ id: `file-${completedPuts}` });
        }
        throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
      };
      const limits = readUploadLimits();
      const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", sheetId: "sheet" };
      const request = () =>
        uploadOneFile({
          config,
          limits,
          fetchImpl,
          request: multipart(
            {
              submissionId: created.submissionId,
              uploadToken: created.uploadToken ?? "",
              clientFileKey: zipKey,
              size: String(zip.byteLength),
              entries: JSON.stringify(keys),
            },
            "pack.zip",
            zip,
          ),
        });
      const partial = await request();
      assert.equal(partial.ok, true);
      assert.equal(await archiveStatus(created.submissionId), "uploaded");
      const archiveId = await archiveIdFor(created.submissionId);
      await assert.rejects(() => extractStoredArchive(archiveId, fetchImpl, config));
      assert.equal(await chunkCount(created.submissionId), true);
      const failed = await archiveStatus(created.submissionId);
      assert.equal(failed, "failed");
      failVideoB = false;
      await extractStoredArchive(archiveId, fetchImpl, config);
      const afterFinish = resumable;
      assert.equal(await chunkCount(created.submissionId), false);
      assert.equal(await archiveStatus(created.submissionId), "extracted");
      const again = await request();
      assert.equal(again.ok, true, JSON.stringify(again.files));
      assert.equal(resumable, afterFinish);
      const linked = await getPool().query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM videos v
         JOIN submissions s ON s.id = v.submission_id
         WHERE s.public_id = $1 AND v.source_archive_id IS NOT NULL`,
        [created.submissionId],
      );
      assert.equal(Number(linked.rows[0]?.count ?? 0) >= 2, true);
    } finally {
      restoreFolders();
    }
  });
});

async function chunkCount(submissionId: string) {
  const row = await getPool().query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM upload_chunks chunks
     JOIN upload_sessions sessions ON sessions.id = chunks.upload_session_id
     JOIN submissions submissions ON submissions.id = sessions.submission_id
     WHERE submissions.public_id = $1 AND sessions.kind = 'archive'`,
    [submissionId],
  );
  return Number(row.rows[0]?.count ?? 0) > 0;
}

async function archiveIdFor(submissionId: string) {
  const row = await getPool().query<{ id: string }>(
    `SELECT archives.id::text FROM archives JOIN submissions ON submissions.id = archives.submission_id WHERE submissions.public_id = $1`,
    [submissionId],
  );
  return Number(row.rows[0]?.id);
}

async function archiveStatus(submissionId: string) {
  const row = await getPool().query<{ status: string }>(
    `SELECT archives.status
     FROM archives
     JOIN submissions ON submissions.id = archives.submission_id
     WHERE submissions.public_id = $1`,
    [submissionId],
  );
  return row.rows[0]?.status;
}

function multipart(fields: Record<string, string>, filename: string, file: Buffer) {
  const boundary = "----archiveretry";
  const chunks: Uint8Array[] = [
    Buffer.from(Object.entries(fields).map(([key, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`).join("")),
  ];
  chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`));
  chunks.push(new Uint8Array(file));
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return new Request("http://localhost/api/submissions", {
    method: "POST",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    body: Buffer.concat(chunks),
  });
}
