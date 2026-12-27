export type RecordingFacts = {
  storageStatus: string | null;
  dogId: string | null;
  reviewStatus: string;
  organizationStatus: string;
  recordedOnStatus: string;
  surfaceStatus: string;
  cameraAngleStatus: string;
  gaitStatus: string;
  slowMotionStatus: string;
  permissionStatus: string;
  movementDirectionStatus?: string;
  visibleLimbsStatus?: string;
  wholeDogVisibleStatus?: string;
  cameraPositionStatus?: string;
  videoQualityStatus?: string;
  lightingStatus?: string;
  recordingDeviceStatus?: string;
};

/** Separates missing facts from facts the researcher marked unknown. Does not invent values. */
export function recordingGaps(facts: RecordingFacts) {
  const missing: string[] = [];
  const unknown: string[] = [];
  if (!facts.storageStatus || facts.storageStatus === "pending") missing.push("stored file");
  if (!facts.dogId) missing.push("dog");
  note(facts.recordedOnStatus, "recording date", missing, unknown);
  note(facts.surfaceStatus, "surface", missing, unknown);
  note(facts.cameraAngleStatus, "camera angle", missing, unknown);
  note(facts.gaitStatus, "gait", missing, unknown);
  note(facts.slowMotionStatus, "slow motion", missing, unknown);
  note(facts.permissionStatus, "usage permission", missing, unknown);
  if (facts.movementDirectionStatus) note(facts.movementDirectionStatus, "movement direction", missing, unknown);
  if (facts.visibleLimbsStatus) note(facts.visibleLimbsStatus, "visible limbs", missing, unknown);
  if (facts.wholeDogVisibleStatus) note(facts.wholeDogVisibleStatus, "whole dog visible", missing, unknown);
  if (facts.cameraPositionStatus) note(facts.cameraPositionStatus, "camera position", missing, unknown);
  if (facts.videoQualityStatus) note(facts.videoQualityStatus, "video quality", missing, unknown);
  if (facts.lightingStatus) note(facts.lightingStatus, "lighting", missing, unknown);
  if (facts.recordingDeviceStatus) note(facts.recordingDeviceStatus, "recording device", missing, unknown);
  return {
    missing,
    unknown,
    awaitingReview: facts.reviewStatus === "incoming" || facts.reviewStatus === "testing" || facts.reviewStatus === "on_hold",
    organized: facts.organizationStatus === "organized",
  };
}

function note(status: string, label: string, missing: string[], unknown: string[]) {
  if (status === "unknown") unknown.push(label);
  else if (status === "not_provided") missing.push(label);
}
