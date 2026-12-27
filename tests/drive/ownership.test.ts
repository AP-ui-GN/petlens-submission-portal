import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prepareDriveTree } from "../../src/server/services/submissions";
import { resetDatabase, sampleSubmission } from "../helpers/db";
import { getPool } from "../../src/server/db/pool";

describe("submission folder ownership", () => {
  it("creates a private object prefix for the submission and reuses it", async () => {
    await resetDatabase();
    process.env.PETLENS_LOCAL_STORAGE_ROOT = `/tmp/petlens-tree-${Date.now()}`;
    const created = await sampleSubmission("new-folder");
    const tree = await prepareDriveTree(null, created.submissionId);
    assert.equal(tree.rootId, `submissions/${created.submissionId}`);
    const again = await prepareDriveTree(null, created.submissionId);
    assert.equal(again.rootId, tree.rootId);
    const rows = await getPool().query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM storage_containers WHERE provider_container_id LIKE $1",
      [`submissions/${created.submissionId}%`],
    );
    assert.equal(Number(rows.rows[0]?.count ?? 0) >= 4, true);
  });
});
