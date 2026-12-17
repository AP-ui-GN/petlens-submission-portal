import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { organizeReviewedVideo } from "../../src/server/services/organize";
import { reviewVideo } from "../../src/server/services/review";
import { reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";
import { DRIVE, disposableFolderResponse, useDisposableDriveEnv } from "../helpers/drive-env";

describe("video organization", () => {
  it("moves an approved video into the existing approved folder and does not move it twice", async () => {
    await resetDatabase();
    const created = await sampleSubmission("organize");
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
    const video = await getPool().query<{ id: string; public_id: string }>("SELECT id::text, public_id FROM videos WHERE client_file_key = $1", [key]);
    const videoId = Number(video.rows[0]?.id);
    await getPool().query(
      `UPDATE storage_objects SET provider_object_id = 'drive-file-1', status = 'stored'
       WHERE id = (SELECT storage_object_id FROM videos WHERE id = $1)`,
      [videoId],
    );
    const admin = await getPool().query<{ id: string }>(
      "INSERT INTO admin_users (email, display_name, role) VALUES ('reviewer@petlens.test', 'Reviewer', 'admin') RETURNING id",
    );
    const saved = await reviewVideo({ videoPublicId: video.rows[0]?.public_id ?? "", decision: "approved", reason: "Clear gait.", adminId: Number(admin.rows[0]?.id) });
    assert.equal(saved.reviewStatus, "approved");
    const pending = await getPool().query<{ organization_status: string; jobs: string }>(
      `SELECT v.organization_status, (SELECT COUNT(*)::text FROM jobs WHERE kind = 'drive.organize') AS jobs FROM videos v WHERE v.id = $1`,
      [videoId],
    );
    assert.equal(pending.rows[0]?.organization_status, "pending");
    assert.equal(Number(pending.rows[0]?.jobs), 1);
    const previous = {
      id: process.env.GOOGLE_OAUTH_CLIENT_ID,
      secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
      refresh: process.env.GOOGLE_OAUTH_REFRESH_TOKEN,
      sheet: process.env.GOOGLE_SHEET_ID,
    };
    process.env.GOOGLE_OAUTH_CLIENT_ID = "client";
    process.env.GOOGLE_OAUTH_CLIENT_SECRET = "secret";
    process.env.GOOGLE_OAUTH_REFRESH_TOKEN = "refresh";
    process.env.GOOGLE_SHEET_ID = "sheet";
    const restoreFolders = useDisposableDriveEnv();
    let moves = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (decodeURIComponent(url).includes("Petlens")) throw new Error("name lookup");
      const folder = disposableFolderResponse(url);
      if (folder) return folder;
      if (url.includes("fields=parents")) return Response.json({ parents: [DRIVE.incoming] });
      if (init?.method === "PATCH") {
        moves += 1;
        assert.match(url, new RegExp(`addParents=${DRIVE.approved}`));
        return Response.json({ id: "drive-file-1" });
      }
      throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
    };
    try {
      const moved = await organizeReviewedVideo(videoId, fetchImpl);
      assert.equal(moved.organized, true);
      assert.equal(moves, 1);
      const again = await organizeReviewedVideo(videoId, fetchImpl);
      assert.equal(again.already, true);
      assert.equal(moves, 1);
      const status = await getPool().query<{ organization_status: string }>("SELECT organization_status FROM videos WHERE id = $1", [videoId]);
      assert.equal(status.rows[0]?.organization_status, "organized");
    } finally {
      restore("GOOGLE_OAUTH_CLIENT_ID", previous.id);
      restore("GOOGLE_OAUTH_CLIENT_SECRET", previous.secret);
      restore("GOOGLE_OAUTH_REFRESH_TOKEN", previous.refresh);
      restore("GOOGLE_SHEET_ID", previous.sheet);
      restoreFolders();
    }
  });

  it("does not invent an approved folder when the existing one is missing", async () => {
    await resetDatabase();
    const created = await sampleSubmission("organize-missing");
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
    const video = await getPool().query<{ id: string }>("SELECT id::text FROM videos WHERE client_file_key = $1", [key]);
    const videoId = Number(video.rows[0]?.id);
    await getPool().query(
      `UPDATE videos SET review_status = 'approved', organization_status = 'pending' WHERE id = $1`,
      [videoId],
    );
    await getPool().query(
      `UPDATE storage_objects SET provider_object_id = 'drive-file-1', status = 'stored'
       WHERE id = (SELECT storage_object_id FROM videos WHERE id = $1)`,
      [videoId],
    );
    process.env.GOOGLE_OAUTH_CLIENT_ID = "client";
    process.env.GOOGLE_OAUTH_CLIENT_SECRET = "secret";
    process.env.GOOGLE_OAUTH_REFRESH_TOKEN = "refresh";
    process.env.GOOGLE_SHEET_ID = "sheet";
    const restoreFolders = useDisposableDriveEnv();
    let createdFolders = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "token" });
      if (decodeURIComponent(url).includes("Petlens")) throw new Error("name lookup");
      if (init?.method === "POST" || init?.method === "PATCH") createdFolders += 1;
      if (url.includes(`/files/${DRIVE.approved}?`)) return new Response("missing", { status: 404 });
      const folder = disposableFolderResponse(url);
      if (folder) return folder;
      return new Response("missing", { status: 404 });
    };
    try {
    await assert.rejects(() => organizeReviewedVideo(videoId, fetchImpl), /could not be verified/);
    assert.equal(createdFolders, 0);
    const status = await getPool().query<{ organization_status: string }>("SELECT organization_status FROM videos WHERE id = $1", [videoId]);
    assert.equal(status.rows[0]?.organization_status, "failed");
    } finally {
      restoreFolders();
    }
  });
});

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
