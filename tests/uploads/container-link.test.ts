import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { markUploadFailed, recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

async function addContainers(submissionId: string) {
  const submission = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [submissionId]);
  const id = submission.rows[0]?.id;
  for (const [kind, folder] of [
    ["root", "root-folder"],
    ["videos", "videos-folder"],
    ["documents", "documents-folder"],
    ["dataset", "dataset-folder"],
  ] as const) {
    await getPool().query(
      `INSERT INTO storage_containers (submission_id, kind, provider, provider_container_id, display_path)
       VALUES ($1, $2, 'gdrive', $3, $4)`,
      [id, kind, folder, `${submissionId}/${kind}`],
    );
  }
  return id;
}

async function linkedFolder(clientFileKey: string) {
  const result = await getPool().query<{ kind: string | null; provider_container_id: string | null; provider_object_id: string | null; status: string }>(
    `SELECT containers.kind, containers.provider_container_id, objects.provider_object_id, objects.status
     FROM upload_sessions sessions
     JOIN storage_objects objects ON objects.id = sessions.storage_object_id
     LEFT JOIN storage_containers containers ON containers.id = objects.container_id
     WHERE sessions.client_file_key = $1`,
    [clientFileKey],
  );
  return result.rows[0];
}

describe("storage container linkage", () => {
  it("keeps each completed file on the folder for its type and exposes those file ids to the submission mirror", async () => {
    await resetDatabase();
    const created = await sampleSubmission("container");
    await addContainers(created.submissionId);
    const firstKey = crypto.randomUUID();
    const secondKey = crypto.randomUUID();
    const documentKey = crypto.randomUUID();
    const archiveKey = crypto.randomUUID();
    const failedKey = crypto.randomUUID();
    const first = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: firstKey,
      name: "walk.mp4",
      relativePath: "walk.mp4",
      category: "video",
      size: 10,
      mimeType: "video/mp4",
      maxSubmissionBytes: 10_000,
    });
    const second = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: secondKey,
      name: "walk.mp4",
      relativePath: "walk.mp4",
      category: "video",
      size: 12,
      mimeType: "video/mp4",
      maxSubmissionBytes: 10_000,
    });
    const document = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: documentKey,
      name: "protocol.txt",
      relativePath: "protocol.txt",
      category: "document",
      size: 8,
      mimeType: "text/plain",
      maxSubmissionBytes: 10_000,
    });
    const archive = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: archiveKey,
      name: "trials.zip",
      relativePath: "trials.zip",
      category: "archive",
      size: 20,
      mimeType: "application/zip",
      maxSubmissionBytes: 10_000,
    });
    const failed = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: failedKey,
      name: "broken.mp4",
      relativePath: "broken.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 10_000,
    });
    assert.equal((await linkedFolder(firstKey))?.provider_container_id, "videos-folder");
    await recordChunk(first.id, 10, "drive-video-1", Buffer.from("a"));
    await recordChunk(second.id, 12, "drive-video-2", Buffer.from("b"));
    await recordChunk(document.id, 8, "drive-doc-1", Buffer.from("c"));
    await recordChunk(archive.id, 20, "drive-zip-1", Buffer.from("d"));
    await markUploadFailed(failed.id, "The upload stopped.");
    const again = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: firstKey,
      name: "walk.mp4",
      relativePath: "walk.mp4",
      category: "video",
      size: 10,
      mimeType: "video/mp4",
      maxSubmissionBytes: 10_000,
    });
    assert.equal(again.driveFileId, "drive-video-1");
    assert.equal((await linkedFolder(secondKey))?.provider_container_id, "videos-folder");
    assert.equal((await linkedFolder(documentKey))?.provider_container_id, "documents-folder");
    assert.equal((await linkedFolder(archiveKey))?.provider_container_id, "dataset-folder");
    assert.equal((await linkedFolder(failedKey))?.provider_object_id, null);
    assert.equal((await linkedFolder(firstKey))?.status, "stored");
    const submission = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [created.submissionId]);
    const mirrored = await getPool().query<{ provider_object_id: string }>(
      `SELECT provider_object_id FROM storage_objects objects
       JOIN storage_containers containers ON containers.id = objects.container_id
       WHERE containers.submission_id = $1 AND objects.provider_object_id IS NOT NULL
       ORDER BY provider_object_id`,
      [submission.rows[0]?.id],
    );
    assert.deepEqual(
      mirrored.rows.map((row) => row.provider_object_id),
      ["drive-doc-1", "drive-video-1", "drive-video-2", "drive-zip-1"],
    );
    const storedNames = await getPool().query<{ stored_name: string }>(
      "SELECT stored_name FROM storage_objects WHERE original_filename = 'walk.mp4' ORDER BY stored_name",
    );
    assert.equal(new Set(storedNames.rows.map((row) => row.stored_name)).size, 2);
  });

  it("links the file when the folder row appears after the reservation", async () => {
    await resetDatabase();
    const created = await sampleSubmission("container-late");
    const key = crypto.randomUUID();
    const reserved = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: key,
      name: "late.mp4",
      relativePath: "late.mp4",
      category: "video",
      size: 6,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    assert.equal((await linkedFolder(key))?.provider_container_id, null);
    await addContainers(created.submissionId);
    await recordChunk(reserved.id, 6, "drive-late", Buffer.from("late"));
    assert.equal((await linkedFolder(key))?.provider_container_id, "videos-folder");
    assert.equal((await linkedFolder(key))?.provider_object_id, "drive-late");
  });

  it("does not attach a folder that belongs to another submission", async () => {
    await resetDatabase();
    const created = await sampleSubmission("container-guard");
    const other = await sampleSubmission("container-other");
    const createdId = await addContainers(created.submissionId);
    const otherId = await addContainers(other.submissionId);
    const reserved = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: crypto.randomUUID(),
      name: "clip.mp4",
      relativePath: "clip.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    const foreign = await getPool().query<{ id: string }>(
      "SELECT id::text FROM storage_containers WHERE submission_id = $1 AND kind = 'videos'",
      [otherId],
    );
    await assert.rejects(
      getPool().query("UPDATE storage_objects SET container_id = $2 WHERE id = (SELECT storage_object_id FROM upload_sessions WHERE id = $1)", [
        reserved.id,
        foreign.rows[0]?.id,
      ]),
      /different submission/,
    );
    const own = await getPool().query<{ container_id: string }>(
      "SELECT container_id::text FROM storage_objects WHERE id = (SELECT storage_object_id FROM upload_sessions WHERE id = $1)",
      [reserved.id],
    );
    const ownContainer = await getPool().query<{ id: string }>(
      "SELECT id::text FROM storage_containers WHERE submission_id = $1 AND kind = 'videos'",
      [createdId],
    );
    assert.equal(own.rows[0]?.container_id, ownContainer.rows[0]?.id);
  });
});
