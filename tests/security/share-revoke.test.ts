import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resetDatabase, sampleSubmission } from "../helpers/db";
import { registerPortalAccount } from "../../src/server/auth/portal";
import { videoDetail } from "../../src/server/services/data-center";
import { createDatasetShare, revokeDatasetShare } from "../../src/server/services/shares";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { getPool } from "../../src/server/db/pool";

describe("dataset share revocation", () => {
  it("blocks a previously shared researcher after the share is revoked", async () => {
    await resetDatabase();
    const created = await sampleSubmission("revoke");
    const key = crypto.randomUUID();
    await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: key,
      name: "shared.mp4",
      relativePath: "shared.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    const session = await getPool().query<{ id: string }>("SELECT id FROM upload_sessions WHERE client_file_key = $1", [key]);
    await recordChunk(session.rows[0]?.id ?? "", 4, "local-shared");
    const video = await getPool().query<{ public_id: string; id: string }>("SELECT public_id, id::text FROM videos WHERE client_file_key = $1", [key]);
    await getPool().query("UPDATE videos SET review_status = 'approved' WHERE id = $1", [video.rows[0]?.id]);
    await registerPortalAccount({
      email: "reader-revoke@lab.edu",
      fullName: "Reader",
      password: "correct horse battery",
      kind: "researcher",
    });
    const account = await getPool().query<{ id: string }>("SELECT id::text FROM portal_accounts WHERE email = 'reader-revoke@lab.edu'");
    await getPool().query("INSERT INTO admin_users (email, display_name, role) VALUES ('admin-revoke@petlens.test', 'Admin', 'admin')");
    const admin = await getPool().query<{ id: string }>("SELECT id::text FROM admin_users WHERE email = 'admin-revoke@petlens.test'");
    const share = await createDatasetShare({
      email: "reader-revoke@lab.edu",
      scopeType: "submission",
      scopeId: created.submissionId,
      adminId: Number(admin.rows[0]?.id),
    });
    const scope = { kind: "portal" as const, email: "reader-revoke@lab.edu", accountId: Number(account.rows[0]?.id) };
    const before = await videoDetail(video.rows[0]?.public_id ?? "", scope);
    assert.equal(before?.public_id, video.rows[0]?.public_id);
    await revokeDatasetShare(Number(share.shareId), Number(admin.rows[0]?.id));
    const after = await videoDetail(video.rows[0]?.public_id ?? "", scope);
    assert.equal(after, null);
  });
});
