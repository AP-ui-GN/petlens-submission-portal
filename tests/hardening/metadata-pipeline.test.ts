import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPool } from "../../src/server/db/pool";
import { submissionDetail } from "../../src/server/services/admin-queries";
import { listVideos, videosToCsv } from "../../src/server/services/exports";
import { applyDogPlan, replaceSubmissionContributors, updateVideoMetadata } from "../../src/server/services/identity";
import { finalizePortalSubmission } from "../../src/server/services/submissions";
import { recordChunk, reserveUpload } from "../../src/server/uploads/sessions";
import { resetDatabase, sampleSubmission } from "../helpers/db";

describe("research metadata pipeline", () => {
  it("keeps gait metadata, dog facts, and additional researchers through finalize, admin, export, and the sheet mirror", async () => {
    await resetDatabase();
    const created = await sampleSubmission("pipeline");
    const key = crypto.randomUUID();
    const session = await reserveUpload({
      submissionId: created.submissionId,
      clientFileKey: key,
      name: "rear-run.mp4",
      relativePath: "rear-run.mp4",
      category: "video",
      size: 4,
      mimeType: "video/mp4",
      maxSubmissionBytes: 1000,
    });
    await recordChunk(session.id, 4, "drive-pipeline");
    const submission = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [created.submissionId]);
    const submissionId = Number(submission.rows[0]?.id);
    const dogRef = crypto.randomUUID();
    await applyDogPlan(submissionId, [{
      clientRef: dogRef,
      label: "TEST DATA dog",
      breedReported: "Mix",
      breedReportedStatus: "provided",
      ageMonths: 36,
      ageMonthsStatus: "provided",
      weightKg: 22.5,
      weightKgStatus: "provided",
      notes: "White chest mark",
      files: [key],
    }]);
    await updateVideoMetadata(submissionId, key, {
      recordedOn: "2026-04-02",
      recordedOnStatus: "provided",
      surfaceCode: "grass",
      surfaceStatus: "provided",
      cameraAngleCode: "rear",
      cameraAngleStatus: "provided",
      gaitTypeCode: "run",
      gaitTypeStatus: "provided",
      isSlowMotion: false,
      isSlowMotionStatus: "provided",
      movementDirectionCode: "away_from_camera",
      movementDirectionStatus: "provided",
      visibleLimbs: "front_left,hind_right",
      visibleLimbsStatus: "provided",
      wholeDogVisible: true,
      wholeDogVisibleStatus: "provided",
      cameraPositionCode: "ground_level",
      cameraPositionStatus: "provided",
      videoQualityCode: "usable",
      videoQualityStatus: "provided",
      lightingCode: "adequate",
      lightingStatus: "provided",
      recordingDevice: "TEST DATA camera",
      recordingDeviceStatus: "provided",
    });
    await updateVideoMetadata(submissionId, key, {
      lightingStatus: "unknown",
      recordingDeviceStatus: "not_provided",
    });
    await replaceSubmissionContributors(submissionId, [
      { fullName: "TEST DATA PI", email: "pi@example.edu", role: "principal_investigator" },
    ]);
    await finalizePortalSubmission({
      config: null,
      submissionId: created.submissionId,
      uploadToken: created.uploadToken ?? "",
      failedCount: 0,
      record: {
        fullName: "Ruth Chen",
        email: "r.chen.pipeline@northbank.edu",
        organizationName: "Northbank",
        fieldOfResearch: "Gait",
        researchDetails: "Side view.",
        notes: "A Labrador is short-striding. The protocol covers the walkway. Side videos show the stride.",
      },
    });

    const detail = await submissionDetail(created.submissionId);
    assert.equal(detail?.dogs[0]?.breed_reported, "Mix");
    assert.equal(detail?.dogs[0]?.notes, "White chest mark");
    assert.equal(detail?.videos[0]?.camera_angle_code, "rear");
    assert.equal(detail?.videos[0]?.gait_type_code, "run");
    assert.equal(detail?.videos[0]?.lighting_status, "unknown");
    assert.equal(detail?.videos[0]?.lighting_code, null);
    assert.equal(detail?.videos[0]?.recording_device_status, "not_provided");
    assert.equal(detail?.contributors[0]?.full_name, "TEST DATA PI");

    const exported = await listVideos({ submission: created.submissionId }, false);
    const row = exported.data[0] as { camera_angle?: { value?: unknown }; gait_type?: { value?: unknown }; lighting?: { status?: unknown; value?: unknown } };
    assert.equal(row.camera_angle?.value, "rear");
    assert.equal(row.gait_type?.value, "run");
    assert.equal(row.lighting?.status, "unknown");
    assert.equal(row.lighting?.value, null);
    const csv = videosToCsv(exported.data as Array<Record<string, unknown>>);
    assert.equal(csv.includes("White chest mark"), true);
    assert.equal(csv.includes("breed_status"), true);
    assert.equal(csv.includes("@"), false);
    const ownerExport = await listVideos({ submission: created.submissionId }, true);
    const ownerCsv = videosToCsv(ownerExport.data as Array<Record<string, unknown>>, true);
    assert.equal(ownerCsv.includes("TEST DATA PI"), true);
  });
});
