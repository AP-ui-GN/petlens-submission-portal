import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { consentProof, resetDatabase, sampleSubmission } from "../helpers/db";
import { createResearchSubmission } from "../../src/server/services/submissions";
import { registerPortalAccount } from "../../src/server/auth/portal";
import { listDataCenterFiles, videoDetail } from "../../src/server/services/data-center";
import { createDatasetShare } from "../../src/server/services/shares";
import { reserveUpload, recordChunk } from "../../src/server/uploads/sessions";
import { getPool } from "../../src/server/db/pool";

async function storedVideo(submissionId: string, name: string) {
  const key = crypto.randomUUID();
  await reserveUpload({
    submissionId,
    clientFileKey: key,
    name,
    relativePath: name,
    category: "video",
    size: 4,
    mimeType: "video/mp4",
    maxSubmissionBytes: 1000,
  });
  const session = await getPool().query<{ id: string }>("SELECT id FROM upload_sessions WHERE client_file_key = $1", [key]);
  await recordChunk(session.rows[0]?.id ?? "", 4, `local-${name}`);
  const video = await getPool().query<{ public_id: string; id: string }>(
    "SELECT public_id, id::text FROM videos WHERE client_file_key = $1",
    [key],
  );
  return video.rows[0]!;
}

describe("Data Center access", () => {
  it("keeps one organization from browsing another organization's files", async () => {
    await resetDatabase();
    const first = await createResearchSubmission({
      fullName: "Ruth Chen",
      email: "r.chen@northbank.edu",
      organizationName: "Northbank",
      fieldOfResearch: "Gait",
      researchDetails: "Side-view trials.",
      notes: "Northbank only",
      idempotencyKey: crypto.randomUUID(),
      ...(await consentProof()),
    });
    const second = await createResearchSubmission({
      fullName: "Alex Kim",
      email: "a.kim@eastbank.edu",
      organizationName: "Eastbank",
      fieldOfResearch: "Gait",
      researchDetails: "Rear-view trials.",
      notes: "Eastbank only",
      idempotencyKey: crypto.randomUUID(),
      ...(await consentProof()),
    });
    const video = await storedVideo(second.submissionId, "east.mp4");
    const visible = await listDataCenterFiles({
      scope: { kind: "portal", email: "r.chen@northbank.edu", accountId: 1 },
    });
    assert.equal(visible.some((file) => file.public_id === video.public_id), false);
    const detail = await videoDetail(video.public_id, { kind: "portal", email: "r.chen@northbank.edu", accountId: 1 });
    assert.equal(detail, null);
    void first;
  });

  it("lets a shared researcher see an approved video and hides unapproved files", async () => {
    await resetDatabase();
    const created = await sampleSubmission("share");
    const video = await storedVideo(created.submissionId, "shared.mp4");
    await registerPortalAccount({
      email: "reader@lab.edu",
      fullName: "Dataset Reader",
      password: "correct horse battery",
      kind: "researcher",
    });
    const account = await getPool().query<{ id: string }>("SELECT id::text FROM portal_accounts WHERE email = 'reader@lab.edu'");
    await getPool().query(
      "INSERT INTO admin_users (email, display_name, role) VALUES ('admin-share@petlens.test', 'Admin', 'admin')",
    );
    const admin = await getPool().query<{ id: string }>("SELECT id::text FROM admin_users WHERE email = 'admin-share@petlens.test'");
    await createDatasetShare({
      email: "reader@lab.edu",
      scopeType: "submission",
      scopeId: created.submissionId,
      adminId: Number(admin.rows[0]?.id),
    });
    const before = await videoDetail(video.public_id, {
      kind: "portal",
      email: "reader@lab.edu",
      accountId: Number(account.rows[0]?.id),
    });
    assert.equal(before, null);
    await getPool().query("UPDATE videos SET review_status = 'approved' WHERE id = $1", [video.id]);
    const after = await videoDetail(video.public_id, {
      kind: "portal",
      email: "reader@lab.edu",
      accountId: Number(account.rows[0]?.id),
    });
    assert.equal(after?.public_id, video.public_id);
  });

  it("does not treat a missing scope as permission to list every file", async () => {
    await resetDatabase();
    const created = await sampleSubmission("noscope");
    await storedVideo(created.submissionId, "hidden.mp4");
    const files = await listDataCenterFiles({});
    assert.equal(files.length, 0);
  });
});
