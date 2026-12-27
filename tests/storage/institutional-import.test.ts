import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { zipSync } from "fflate";
import { importManifestPackage } from "../../src/server/services/imports";
import { getPool } from "../../src/server/db/pool";
import { resetDatabase } from "../helpers/db";

describe("institutional import", () => {
  it("stores verified files in PetLens object storage", async () => {
    await resetDatabase();
    process.env.PETLENS_LOCAL_STORAGE_ROOT = `/tmp/petlens-import-${Date.now()}`;
    const video = Buffer.from("xxxxftypisom-import-video");
    const notes = Buffer.from("protocol notes");
    const archive = Buffer.from(zipSync({
      "walk.mp4": video,
      "protocol.txt": notes,
    }));
    const manifest = JSON.stringify({
      submissionId: "UNI-IMPORT-1",
      files: [
        { name: "walk.mp4", sha256: createHash("sha256").update(video).digest("hex"), size: video.byteLength },
        { name: "protocol.txt", sha256: createHash("sha256").update(notes).digest("hex"), size: notes.byteLength },
      ],
    });
    const imported = await importManifestPackage({
      organizationName: "Northbank University",
      manifestText: manifest,
      archiveBytes: archive,
      adminId: 1,
    });
    assert.match(imported.submissionId ?? "", /^PL-\d{4}-\d+/);
    const submission = await getPool().query<{ collection_code: string; intake_status: string }>(
      "SELECT collection_code, intake_status FROM submissions WHERE public_id = $1",
      [imported.submissionId],
    );
    assert.equal(submission.rows[0]?.collection_code, "institutional");
    assert.equal(submission.rows[0]?.intake_status, "finalized");
    const files = await getPool().query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM storage_objects so
       JOIN submissions s ON s.id = (
         SELECT submission_id FROM videos WHERE storage_object_id = so.id
         UNION
         SELECT submission_id FROM documents WHERE storage_object_id = so.id
       )
       WHERE s.public_id = $1 AND so.status = 'stored' AND so.sha256 IS NOT NULL`,
      [imported.submissionId],
    );
    assert.equal(files.rows[0]?.count, "2");
  });

  it("rejects a package whose checksum does not match", async () => {
    await resetDatabase();
    process.env.PETLENS_LOCAL_STORAGE_ROOT = `/tmp/petlens-import-bad-${Date.now()}`;
    const video = Buffer.from("xxxxftypisom-import-video");
    const archive = Buffer.from(zipSync({ "walk.mp4": video }));
    await assert.rejects(
      () => importManifestPackage({
        organizationName: "Northbank University",
        manifestText: JSON.stringify({
          submissionId: "UNI-IMPORT-2",
          files: [{ name: "walk.mp4", sha256: "00".repeat(32), size: video.byteLength }],
        }),
        archiveBytes: archive,
        adminId: 1,
      }),
      /checksum/,
    );
  });
});
