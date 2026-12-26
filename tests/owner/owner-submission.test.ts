import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resetDatabase } from "../helpers/db";
import { createOwnerSubmission } from "../../src/server/services/owner-submissions";
import { getPool } from "../../src/server/db/pool";

describe("dog owner submissions", () => {
  it("stores a walking video submission with unknown values and a unique reference", async () => {
    await resetDatabase();
    process.env.PETLENS_LOCAL_STORAGE_ROOT = `/tmp/petlens-owner-${Date.now()}`;
    const file = new File([Buffer.from("fake-video-bytes")], "walk.mp4", { type: "video/mp4" });
    const created = await createOwnerSubmission({
      fullName: "Owner Person",
      email: "owner@example.com",
      dogName: "Mabel",
      breed: "",
      age: "Not sure",
      weight: "",
      category: "walking_gait",
      movement: "Walking",
      surface: "Not sure",
      cameraAngle: "Side",
      recordedOn: "",
      slowMotion: "No",
      observations: "Short clip",
      videos: [file],
    });
    assert.match(created.submissionId, /^PL-\d{4}-\d+/);
    const row = await getPool().query<{ submission_kind: string; owner_category: string; collection_code: string }>(
      "SELECT submission_kind, owner_category, collection_code FROM submissions WHERE public_id = $1",
      [created.submissionId],
    );
    assert.equal(row.rows[0]?.submission_kind, "owner");
    assert.equal(row.rows[0]?.owner_category, "walking_gait");
    assert.equal(row.rows[0]?.collection_code, "owner");
    const details = await getPool().query<{ age_status: string; breed_status: string }>(
      `SELECT d.age_status, d.breed_status
       FROM owner_submission_details d JOIN submissions s ON s.id = d.submission_id
       WHERE s.public_id = $1`,
      [created.submissionId],
    );
    assert.equal(details.rows[0]?.age_status, "unknown");
    assert.equal(details.rows[0]?.breed_status, "not_provided");
  });
});
