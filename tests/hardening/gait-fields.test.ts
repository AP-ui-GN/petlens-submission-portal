import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { replaceSubmissionContributors, updateVideoMetadata } from "../../src/server/services/identity";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("gait research fields", () => {
  it("stores rear, run, and unknown without turning a blank field into a guess", async () => {
    await resetDatabase();
    const created = await sampleSubmission("gait-fields");
    const key = crypto.randomUUID();
    const session = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: key,
      name: "rear.mp4",
      relativePath: "rear.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    await recordChunk(session.id, 4, "drive-gait");
    const submission = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [created.submissionId]);
    await updateVideoMetadata(Number(submission.rows[0]?.id), key, {
      cameraAngleCode: "rear",
      cameraAngleStatus: "provided",
      gaitTypeCode: "run",
      gaitTypeStatus: "provided",
      movementDirectionStatus: "unknown",
      visibleLimbs: "hind_right,front_left",
      visibleLimbsStatus: "provided",
      wholeDogVisible: true,
      wholeDogVisibleStatus: "provided",
      recordingDeviceStatus: "not_provided",
    });
    const row = await getPool().query<{
      camera_angle_code: string;
      gait_type_code: string;
      movement_direction_status: string;
      movement_direction_code: string | null;
      visible_limbs: string;
      recording_device_status: string;
    }>("SELECT camera_angle_code, gait_type_code, movement_direction_status, movement_direction_code, visible_limbs, recording_device_status FROM videos");
    assert.equal(row.rows[0]?.camera_angle_code, "rear");
    assert.equal(row.rows[0]?.gait_type_code, "run");
    assert.equal(row.rows[0]?.movement_direction_status, "unknown");
    assert.equal(row.rows[0]?.movement_direction_code, null);
    assert.equal(row.rows[0]?.visible_limbs, "front_left,hind_right");
    assert.equal(row.rows[0]?.recording_device_status, "not_provided");
    await replaceSubmissionContributors(Number(submission.rows[0]?.id), [
      { fullName: "TEST DATA PI", email: "pi@example.edu", role: "principal_investigator" },
    ]);
    const contributors = await getPool().query<{ role: string }>("SELECT role FROM submission_contributors");
    assert.equal(contributors.rows[0]?.role, "principal_investigator");
  });
});
