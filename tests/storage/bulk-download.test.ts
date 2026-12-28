import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resetDatabase, sampleSubmission } from "../helpers/db";
import { getPool } from "../../src/server/db/pool";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { registerPortalAccount } from "../../src/server/auth/portal";
import { requestBulkDownload, buildBulkDownload, bulkDownloadForActor } from "../../src/server/services/bulk-download";
import { readZipDirectory } from "../../src/lib/zip-directory";
import { currentStorage, resetStorageRuntime } from "../../src/server/storage/runtime";
import { putStoredBytes } from "../../src/server/storage/put";

describe("bulk zip downloads", () => {
  it("prepares an authorized archive and hides it from another organization", async () => {
    await resetDatabase();
    process.env.PETLENS_LOCAL_STORAGE_ROOT = `/tmp/petlens-bulk-${Date.now()}`;
    resetStorageRuntime();
    const created = await sampleSubmission("bulk");
    const key = crypto.randomUUID();
    await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: key,
      name: "clip.mp4",
      relativePath: "clip.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    const session = await getPool().query<{ id: string }>("SELECT id FROM upload_sessions WHERE client_file_key = $1", [key]);
    const objectId = await putStoredBytes({
      container: "incoming/bulk-test",
      name: "clip.mp4",
      bytes: Buffer.from("data"),
      mimeType: "video/mp4",
    });
    await recordChunk(session.rows[0]?.id ?? "", 4, objectId);
    const video = await getPool().query<{ public_id: string }>("SELECT public_id FROM videos WHERE client_file_key = $1", [key]);
    await getPool().query("UPDATE videos SET review_status = 'approved' WHERE public_id = $1", [video.rows[0]?.public_id]);
    await registerPortalAccount({
      email: "bulk-owner@lab.edu",
      fullName: "Owner",
      password: "correct horse battery",
      kind: "researcher",
    });
    const account = await getPool().query<{ id: string; email: string }>("SELECT id::text, email::text FROM portal_accounts WHERE email = 'bulk-owner@lab.edu'");
    const scope = { kind: "portal" as const, email: "bulk-owner@lab.edu", accountId: Number(account.rows[0]?.id) };
    await assert.rejects(
      () => requestBulkDownload(scope, [{ kind: "video", publicId: video.rows[0]?.public_id ?? "" }]),
      /not available|Select/,
    );

    // The sample researcher email owns the submission, so use that portal identity.
    await registerPortalAccount({
      email: "r.chen.bulk@northbank.edu",
      fullName: "Submitter",
      password: "correct horse battery",
      kind: "researcher",
    });
    const owner = await getPool().query<{ id: string }>("SELECT id::text FROM portal_accounts WHERE email = 'r.chen.bulk@northbank.edu'");
    const ownerScope = { kind: "portal" as const, email: "r.chen.bulk@northbank.edu", accountId: Number(owner.rows[0]?.id) };
    const requested = await requestBulkDownload(ownerScope, [{ kind: "video", publicId: video.rows[0]?.public_id ?? "" }]);
    await buildBulkDownload(requested.publicId);
    const ready = await bulkDownloadForActor(requested.publicId, ownerScope);
    assert.equal(ready?.status, "ready");
    const other = await bulkDownloadForActor(requested.publicId, scope);
    assert.equal(other, null);
    const storage = currentStorage();
    const stream = await storage.openRead({ provider: storage.name, id: ready?.object_key ?? "" });
    const reader = stream.getReader();
    const chunks: Buffer[] = [];
    while (true) {
      const piece = await reader.read();
      if (piece.done) break;
      chunks.push(Buffer.from(piece.value));
    }
    const zip = Buffer.concat(chunks);
    assert.equal(readZipDirectory(zip).length, 1);
  });
});
