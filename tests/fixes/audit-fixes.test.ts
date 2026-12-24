import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";
import { describe, it } from "node:test";
import { Client } from "pg";
import { zipSync } from "fflate";
import { POST as createPost } from "../../src/app/api/submissions/route";
import { GET as filesRoute } from "../../src/app/files/[token]/route";
import { createApiToken, revokeApiToken } from "../../src/server/auth/api-tokens";
import { getPool } from "../../src/server/db/pool";
import { grantAllows, revokeGrant } from "../../src/server/services/access";
import { signDownload } from "../../src/server/services/exports";
import { extractStoredArchive, uploadOneFile } from "../../src/server/submissions";
import { readUploadLimits } from "../../src/lib/limits";
import { reserveUpload } from "../../src/server/uploads/sessions";
import { acceptDurableChunk, hashStaged, materializeStaged, pushStagedBytes, stagedByteLength } from "../../src/server/uploads/staging";
import { entryClientKeys } from "../../src/server/uploads/zip-identity";
import { consentProof, resetDatabase, sampleSubmission } from "../helpers/db";
import { disposableFolderResponse, useDisposableDriveEnv } from "../helpers/drive-env";
import type { StorageProvider } from "../../src/server/storage/provider";

function u16(value: number) {
  const buffer = Buffer.alloc(2);
  buffer.writeUInt16LE(value);
  return buffer;
}
function u32(value: number) {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value >>> 0);
  return buffer;
}
function zipStored(files: { name: string; data: Buffer }[]) {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name);
    const sum = crc32(file.data) >>> 0;
    const local = Buffer.concat([
      Buffer.from("504b0304", "hex"),
      u16(20), u16(0), u16(0), u16(0), u16(0),
      u32(sum), u32(file.data.length), u32(file.data.length),
      u16(name.length), u16(0),
      name, Uint8Array.from(file.data),
    ]);
    locals.push(local);
    centrals.push(Buffer.concat([
      Buffer.from("504b0102", "hex"),
      u16(20), u16(20), u16(0), u16(0), u16(0), u16(0),
      u32(sum), u32(file.data.length), u32(file.data.length),
      u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0),
      u32(offset), name,
    ]));
    offset += local.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.concat([
    Buffer.from("504b0506", "hex"),
    u16(0), u16(0), u16(files.length), u16(files.length),
    u32(central.length), u32(offset), u16(0),
  ]);
  return Buffer.concat([...locals, central, end]);
}

function multipart(fields: Record<string, string>, filename: string, file: Buffer) {
  const boundary = "----auditfix";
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

let driveSequence = 1;

function driveFetch() {
  const names: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : "";
    if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
    if (decodeURIComponent(url).includes("Petlens")) throw new Error("name lookup");
    const folder = disposableFolderResponse(url);
    if (folder) return folder;
    if (url.includes("/drive/v3/files?") && init?.method !== "POST") {
      const query = decodeURIComponent(url);
      if (query.includes("PL-")) return Response.json({ files: [{ id: "submission-folder", name: "submission" }] });
      return Response.json({ files: [] });
    }
    if (url === "https://www.googleapis.com/drive/v3/files" && init?.method === "POST") return Response.json({ id: `folder-${driveSequence++}` });
    if (url.includes("uploadType=resumable")) {
      const id = driveSequence++;
      names.push(JSON.parse(body).name as string);
      return new Response("{}", { status: 200, headers: { location: `https://upload.example/${id}` } });
    }
    if (url.startsWith("https://upload.example/")) return Response.json({ id: `file-${driveSequence++}` });
    throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
  };
  return { fetchImpl, names };
}

const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", sheetId: "sheet" };

describe("durable staging", () => {
  it("keeps chunk bytes in Postgres and does not advance the offset before the chunk row exists", async () => {
    await resetDatabase();
    const created = await sampleSubmission("stage");
    const session = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "walk.mp4",
      relativePath: "walk.mp4",
      category: "video",
      size: 6,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    const first = Buffer.from("abc");
    const accepted = await acceptDurableChunk(session.id, 0, first);
    assert.equal(accepted.uploadedBytes, 3);
    const again = await acceptDurableChunk(session.id, 0, first);
    assert.equal(again.duplicate, true);
    assert.equal(again.uploadedBytes, 3);
    await assert.rejects(() => acceptDurableChunk(session.id, 0, Buffer.from("xyz")), /does not match/);
    const child = spawnSync(process.execPath, ["-e", `
      const { Client } = require("pg");
      (async () => {
        const client = new Client({ connectionString: process.env.DATABASE_URL });
        await client.connect();
        const row = await client.query("SELECT encode(bytes, 'hex') AS hex FROM upload_chunks WHERE upload_session_id = $1", [process.argv[1]]);
        console.log(row.rows[0].hex);
        await client.end();
      })().catch((error) => { console.error(error); process.exit(1); });
    `, session.id], { env: process.env, encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stdout.trim(), first.toString("hex"));
    await acceptDurableChunk(session.id, 3, Buffer.from("def"));
    const digest = await hashStaged(session.id);
    assert.equal(digest?.toString("hex"), createHash("sha256").update("abcdef").digest("hex"));
    const directory = await mkdtemp(path.join(tmpdir(), "staged-"));
    try {
      const restored = path.join(directory, "walk.mp4");
      await materializeStaged(session.id, restored);
      assert.equal(await readFile(restored, "utf8"), "abcdef");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    const shaRow = await getPool().query("SELECT sha256 IS NULL AS missing FROM storage_objects WHERE id = $1", [session.storageObjectId]);
    assert.equal(shaRow.rows[0]?.missing, true);
  });

  it("opens a replacement provider session and resends the staged bytes", async () => {
    await resetDatabase();
    const created = await sampleSubmission("recover");
    const payload = Buffer.from("0123456789");
    const session = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "walk.mp4",
      relativePath: "walk.mp4",
      category: "video",
      size: payload.byteLength,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    await acceptDurableChunk(session.id, 0, payload.subarray(0, 4));
    await acceptDurableChunk(session.id, 4, payload.subarray(4));
      const seen: string[] = [];
      let sessionsOpened = 0;
      const provider: Pick<StorageProvider, "name" | "beginUpload" | "uploadChunk"> = {
      name: "fake",
      async beginUpload() {
        sessionsOpened += 1;
        return { providerState: `session-${sessionsOpened}` };
      },
      async uploadChunk(request) {
        if (request.providerState === "session-1") throw new Error("The resumable session expired.");
        seen.push(Buffer.from(request.bytes).toString("utf8"));
        const next = request.offset + request.bytes.byteLength;
        if (next === request.total) {
          return { status: "complete", nextOffset: next, object: { ref: { provider: "fake", id: "object-1" }, size: next } };
        }
        return { status: "more", nextOffset: next };
      },
    };
    const pushed = await pushStagedBytes({ sessionId: session.id, provider, containerId: "container-1" });
    assert.equal(pushed.replacedSession, true);
    assert.equal(pushed.fileId, "object-1");
    assert.equal(seen.join(""), payload.toString("utf8"));
    const stored = await getPool().query<{ sha256: Buffer }>("SELECT sha256 FROM storage_objects WHERE id = $1", [session.storageObjectId]);
    assert.equal(stored.rows[0]?.sha256.toString("hex"), createHash("sha256").update(payload).digest("hex"));
    assert.equal(await stagedByteLength(session.id), 0);
  });

  it("streams a file larger than one staging chunk without changing the checksum", async () => {
    await resetDatabase();
    const created = await sampleSubmission("stream");
    const size = 1024 * 1024 + 100;
    const session = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "walk.mp4",
      relativePath: "walk.mp4",
      category: "video",
      size,
      mimeType: "video/mp4",
      maxSubmissionBytes: size + 10,
    });
    const directory = await mkdtemp(path.join(tmpdir(), "stream-"));
    const filePath = path.join(directory, "walk.mp4");
    const payload = Buffer.alloc(size, 7);
    await writeFile(filePath, payload);
    const { stageLocalFile } = await import("../../src/server/uploads/staging");
    await stageLocalFile(session.id, filePath);
    const digest = await hashStaged(session.id);
    assert.equal(digest?.toString("hex"), createHash("sha256").update(payload).digest("hex"));
    assert.equal(await stagedByteLength(session.id), size);
    await rm(directory, { recursive: true, force: true });
  });

  it("keeps one copy when the same chunk is submitted twice at the same time", async () => {
    await resetDatabase();
    const created = await sampleSubmission("concurrent-chunk");
    const session = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "walk.mp4",
      relativePath: "walk.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    const bytes = Buffer.from("abcd");
    const results = await Promise.allSettled([acceptDurableChunk(session.id, 0, bytes), acceptDurableChunk(session.id, 0, bytes)]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 2);
    const count = await getPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM upload_chunks WHERE upload_session_id = $1", [session.id]);
    assert.equal(count.rows[0]?.count, 1);
    const uploaded = await getPool().query<{ uploaded_bytes: string }>("SELECT uploaded_bytes::text FROM upload_sessions WHERE id = $1", [session.id]);
    assert.equal(uploaded.rows[0]?.uploaded_bytes, "4");
  });

  it("re-reserves an expired session instead of leaving its bytes uncounted", async () => {
    await resetDatabase();
    const created = await sampleSubmission("expire");
    const session = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "old.mp4",
      relativePath: "old.mp4",
      category: "video",
      size: 25,
      mimeType: "video/mp4",
      maxSubmissionBytes: 100,
      now: new Date(Date.now() - 48 * 60 * 60 * 1000),
    });
    const { purgeExpiredSessions } = await import("../../src/server/uploads/sessions");
    await purgeExpiredSessions(new Date());
    const revived = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: session.clientFileKey,
      name: "old.mp4",
      relativePath: "old.mp4",
      category: "video",
      size: 25,
      mimeType: "video/mp4",
      maxSubmissionBytes: 100,
    });
    const reserved = await getPool().query<{ reserved_bytes: string }>("SELECT reserved_bytes::text FROM submissions WHERE public_id = $1", [created.submissionId]);
    assert.equal(revived.id, session.id);
    assert.equal(revived.storageStatus, "uploading");
    assert.equal(reserved.rows[0]?.reserved_bytes, "25");
  });
});

describe("zip identity", () => {
  it("stores both same-named entries, nested folders, matching checksums, and a failed entry", async () => {
    await resetDatabase();
    const restoreFolders = useDisposableDriveEnv();
    try {
    const created = await sampleSubmission("zip");
    assert.ok(created.uploadToken);
    const sameName = zipStored([
      { name: "walk.mp4", data: Buffer.from("aaaa-video") },
      { name: "walk.mp4", data: Buffer.from("bbbb-different") },
    ]);
    const keys = entryClientKeys("archive", ["walk.mp4", "walk.mp4"], [
      { name: "walk.mp4", clientFileKey: crypto.randomUUID() },
      { name: "walk.mp4", clientFileKey: crypto.randomUUID() },
    ]);
    assert.notEqual(keys[0]?.clientFileKey, keys[1]?.clientFileKey);
    const drive = driveFetch();
    const uploaded = await uploadOneFile({
      config,
      limits: readUploadLimits(),
      fetchImpl: drive.fetchImpl,
      request: multipart({
        submissionId: created.submissionId,
        uploadToken: created.uploadToken,
        clientFileKey: crypto.randomUUID(),
        size: String(sameName.byteLength),
        entries: JSON.stringify(keys),
      }, "pack.zip", sameName),
    });
    assert.equal(uploaded.files.some((file) => file.name === "pack.zip" && file.ok), true);
    await extractSubmissionArchives(created.submissionId, drive.fetchImpl);
    const storedVideos = await getPool().query<{ original_filename: string; provider_object_id: string }>(
      `SELECT so.original_filename, so.provider_object_id
       FROM videos v JOIN storage_objects so ON so.id = v.storage_object_id
       JOIN submissions s ON s.id = v.submission_id WHERE s.public_id = $1 ORDER BY v.id`,
      [created.submissionId],
    );
    const videos = storedVideos.rows.map((row) => ({ name: row.original_filename, ok: Boolean(row.provider_object_id), fileId: row.provider_object_id }));
    assert.equal(videos.length, 2);
    assert.equal(videos.every((file) => file.ok), true);
    assert.notEqual(videos[0]?.fileId, videos[1]?.fileId);
    const hashes = await getPool().query<{ sha256: Buffer; original_filename: string }>(
      `SELECT so.sha256, so.original_filename FROM storage_objects so
       JOIN videos v ON v.storage_object_id = so.id
       JOIN submissions s ON s.id = v.submission_id
       WHERE s.public_id = $1 ORDER BY v.id`,
      [created.submissionId],
    );
    assert.equal(hashes.rows.length, 2);
    assert.notEqual(hashes.rows[0]?.sha256.toString("hex"), hashes.rows[1]?.sha256.toString("hex"));
    assert.equal(hashes.rows[0]?.sha256.toString("hex"), createHash("sha256").update("aaaa-video").digest("hex"));

    const nested = zipSync({ "dogs/walk.mp4": Buffer.from("one-video"), "other/walk.mp4": Buffer.from("one-video") });
    const nestedDrive = driveFetch();
    const nestedCreated = await sampleSubmission("nested");
    const nestedUpload = await uploadOneFile({
      config,
      limits: readUploadLimits(),
      fetchImpl: nestedDrive.fetchImpl,
      request: multipart({
        submissionId: nestedCreated.submissionId,
        uploadToken: nestedCreated.uploadToken ?? "",
        clientFileKey: crypto.randomUUID(),
        size: String(nested.byteLength),
      }, "nested.zip", Buffer.from(nested)),
    });
    assert.equal(nestedUpload.ok, true);
    await extractSubmissionArchives(nestedCreated.submissionId, nestedDrive.fetchImpl);
    const nestedStored = await getPool().query<{ original_filename: string; provider_object_id: string }>(
      `SELECT so.original_filename, so.provider_object_id
       FROM videos v JOIN storage_objects so ON so.id = v.storage_object_id
       JOIN submissions s ON s.id = v.submission_id WHERE s.public_id = $1`,
      [nestedCreated.submissionId],
    );
    const nestedVideos = nestedStored.rows.map((row) => ({ name: row.original_filename, ok: Boolean(row.provider_object_id), fileId: row.provider_object_id }));
    assert.equal(nestedVideos.length, 2);
    assert.equal(nestedVideos.every((file) => file.ok && file.fileId), true);
    assert.notEqual(nestedVideos[0]?.fileId, nestedVideos[1]?.fileId);
    const nestedHash = await getPool().query<{ sha256: Buffer }>(
      `SELECT so.sha256 FROM storage_objects so JOIN videos v ON v.storage_object_id = so.id
       JOIN submissions s ON s.id = v.submission_id WHERE s.public_id = $1`,
      [nestedCreated.submissionId],
    );
    assert.equal(nestedHash.rows[0]?.sha256.toString("hex"), nestedHash.rows[1]?.sha256.toString("hex"));

    const partial = zipStored([
      { name: "../evil.mp4", data: Buffer.from("nope") },
      { name: "ok.mp4", data: Buffer.from("good-video") },
    ]);
    const partialDrive = driveFetch();
    const partialCreated = await sampleSubmission("partial");
    const partialUpload = await uploadOneFile({
      config,
      limits: readUploadLimits(),
      fetchImpl: partialDrive.fetchImpl,
      request: multipart({
        submissionId: partialCreated.submissionId,
        uploadToken: partialCreated.uploadToken ?? "",
        clientFileKey: crypto.randomUUID(),
        size: String(partial.byteLength),
      }, "partial.zip", partial),
    });
    assert.equal(partialUpload.ok, true);
    await assert.rejects(() => extractSubmissionArchives(partialCreated.submissionId, partialDrive.fetchImpl));
    const partialVideos = await getPool().query<{ original_filename: string }>(
      `SELECT so.original_filename FROM videos v
       JOIN storage_objects so ON so.id = v.storage_object_id
       JOIN submissions s ON s.id = v.submission_id
       WHERE s.public_id = $1 AND so.provider_object_id IS NOT NULL`,
      [partialCreated.submissionId],
    );
    assert.equal(partialVideos.rows.some((row) => row.original_filename === "ok.mp4"), true);
    assert.equal(partialVideos.rows.some((row) => row.original_filename === "../evil.mp4"), false);
    } finally {
      restoreFolders();
    }
  });
});

describe("consent and access", () => {
  it("rejects an API create that only sends the public consent version id", async () => {
    await resetDatabase();
    process.env.PETLENS_SKIP_DRIVE = "1";
    const proof = await consentProof();
    const record = {
      fullName: "Ruth Chen",
      email: "api@northbank.edu",
      organizationName: "Northbank",
      fieldOfResearch: "Gait",
      researchDetails: "",
      notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
    };
    const headers = { "content-type": "application/json", origin: "http://localhost", host: "localhost" };
    const versionOnly = await createPost(new Request("http://localhost/api/submissions", {
      method: "POST",
      headers,
      body: JSON.stringify({ intent: "create", record, idempotencyKey: crypto.randomUUID(), consentVersionId: proof.consentVersionId }),
    }));
    assert.equal(versionOnly.status, 400);
    const wrongHash = await createPost(new Request("http://localhost/api/submissions", {
      method: "POST",
      headers,
      body: JSON.stringify({ intent: "create", record, idempotencyKey: crypto.randomUUID(), consentVersionId: proof.consentVersionId, consentAccepted: true, consentBodySha256: "b".repeat(64) }),
    }));
    assert.equal(wrongHash.status, 400);
    const accepted = await createPost(new Request("http://localhost/api/submissions", {
      method: "POST",
      headers,
      body: JSON.stringify({ intent: "create", record, idempotencyKey: crypto.randomUUID(), ...proof }),
    }));
    assert.equal(accepted.status, 200, await accepted.text());
  });

  it("blocks a previously issued file URL after the token or grant is revoked", async () => {
    await resetDatabase();
    const owner = await getPool().query<{ id: string }>(
      "INSERT INTO admin_users (email, display_name, role) VALUES ('owner-fix@petlens.test', 'Owner', 'owner') RETURNING id",
    );
    const dataset = await getPool().query<{ id: string }>(
      "INSERT INTO admin_users (email, display_name, role) VALUES ('dataset-fix@petlens.test', 'Dataset', 'dataset_user') RETURNING id",
    );
    const token = await createApiToken({
      actorUserId: Number(owner.rows[0]?.id),
      userId: Number(dataset.rows[0]?.id),
      name: "dataset",
      scopes: ["videos:read", "videos:download"],
    });
    const created = await sampleSubmission("grant");
    const session = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "walk.mp4",
      relativePath: "walk.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    await acceptDurableChunk(session.id, 0, Buffer.from("walk"));
    await getPool().query(
      "INSERT INTO usage_permission_types (code, label, allows_dataset_access) VALUES ('example-open', 'Example', true) ON CONFLICT (code) DO UPDATE SET allows_dataset_access = true",
    );
    await getPool().query(
      `UPDATE storage_objects SET status = 'stored', provider_object_id = 'drive-1', sha256 = $2 WHERE id = $1`,
      [session.storageObjectId, createHash("sha256").update("walk").digest()],
    );
    await getPool().query(
      "UPDATE videos SET review_status = 'approved', usage_permission_code = 'example-open', usage_permission_status = 'provided' WHERE storage_object_id = $1",
      [session.storageObjectId],
    );
    const video = await getPool().query<{ public_id: string; submission_public_id: string }>(
      `SELECT v.public_id, s.public_id AS submission_public_id FROM videos v JOIN submissions s ON s.id = v.submission_id WHERE v.storage_object_id = $1`,
      [session.storageObjectId],
    );
    const grant = await getPool().query<{ id: string }>(
      "INSERT INTO access_grants (user_id, scope_type, scope_id) VALUES ($1, 'submission', $2) RETURNING id",
      [dataset.rows[0]?.id, video.rows[0]?.submission_public_id],
    );
    assert.equal(await grantAllows(Number(dataset.rows[0]?.id), { submission_public_id: video.rows[0]?.submission_public_id ?? "", dog_public_id: null }), true);
    const signed = signDownload(video.rows[0]?.public_id ?? "", `token:${token.id}`);
    await revokeGrant(Number(grant.rows[0]?.id));
    const afterGrant = await filesRoute(new Request(`http://localhost/files/${signed.token}`), { params: Promise.resolve({ token: signed.token }) });
    assert.equal(afterGrant.status, 404);
    const ownerToken = await createApiToken({ userId: Number(owner.rows[0]?.id), name: "owner", scopes: ["videos:download"] });
    const ownerUrl = signDownload(video.rows[0]?.public_id ?? "", `token:${ownerToken.id}`);
    await revokeApiToken(ownerToken.id);
    const afterToken = await filesRoute(new Request(`http://localhost/files/${ownerUrl.token}`), { params: Promise.resolve({ token: ownerUrl.token }) });
    assert.equal(afterToken.status, 401);
  });

  it("uses the restricted runtime role for ordinary reads and refuses superuser operations", async () => {
    await resetDatabase();
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    const who = await client.query("SELECT current_user");
    assert.equal(who.rows[0]?.current_user, "petlens_app");
    await assert.rejects(() => client.query("CREATE TABLE petlens_should_not_exist (id int)"));
    await assert.rejects(() => client.query("DROP TABLE submissions"));
    await assert.rejects(() => client.query("DELETE FROM consent_records"));
    const readable = await client.query("SELECT COUNT(*)::int AS count FROM consent_versions");
    assert.equal(typeof readable.rows[0]?.count, "number");
    await client.end();
    const created = await sampleSubmission("role");
    assert.match(created.submissionId, /^PL-/);
  });
});

async function extractSubmissionArchives(submissionId: string, fetchImpl: typeof fetch) {
  const archives = await getPool().query<{ id: string }>(
    `SELECT archives.id::text FROM archives JOIN submissions ON submissions.id = archives.submission_id WHERE submissions.public_id = $1`,
    [submissionId],
  );
  for (const archive of archives.rows) await extractStoredArchive(Number(archive.id), fetchImpl, config);
}
