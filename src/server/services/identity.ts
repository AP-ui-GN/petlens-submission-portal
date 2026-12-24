import type { PoolClient } from "pg";
import { getPool } from "@/server/db/pool";
import { withTransaction } from "@/server/db/tx";
import { enqueueSheetSyncIfFinalized } from "@/server/google/sync-queue";
import { isUuid } from "@/lib/ids";

export type FieldStatus = "provided" | "unknown" | "not_provided" | "not_applicable";

function assertProvidedValue(label: string, status: FieldStatus, value: unknown) {
  if (status !== "provided") return;
  if (value == null || value === "" || (typeof value === "number" && !Number.isFinite(value))) {
    throw new Error(`The ${label} is marked provided but has no value. Nothing was changed.`);
  }
}

type RecordingCodeTable =
  | "surface_types"
  | "gait_types"
  | "camera_angles"
  | "movement_directions"
  | "camera_positions"
  | "video_qualities"
  | "lighting_conditions";

const LIMB_CODES = ["front_left", "front_right", "hind_left", "hind_right"] as const;

async function assertKnownCode(table: RecordingCodeTable, status: FieldStatus, code: string | null | undefined) {
  if (status !== "provided" || !code) return;
  const found = await getPool().query(`SELECT code FROM ${table} WHERE code = $1 AND is_active`, [code]);
  if (!found.rowCount) throw new Error("The recording code is not recognized. Nothing was changed.");
}

function normalizedLimbs(status: FieldStatus, value: string | null | undefined) {
  if (status !== "provided") return null;
  const limbs = [...new Set((value ?? "").split(",").map((part) => part.trim()).filter(Boolean))].sort();
  if (limbs.length === 0 || limbs.some((limb) => !LIMB_CODES.includes(limb as (typeof LIMB_CODES)[number]))) {
    throw new Error("The visible limbs are not recognized. Nothing was changed.");
  }
  return limbs.join(",");
}

export type DogPlan = {
  clientRef: string;
  label?: string;
  breedReported?: string | null;
  breedReportedStatus?: FieldStatus;
  ageMonths?: number | null;
  ageMonthsStatus?: FieldStatus;
  weightKg?: number | null;
  weightKgStatus?: FieldStatus;
  claimedDogPublicId?: string | null;
  notes?: string | null;
  files?: string[];
};

export async function applyDogPlan(submissionInternalId: number, dogs: DogPlan[], client?: PoolClient) {
  if (client) return applyDogPlanOn(client, submissionInternalId, dogs);
  return withTransaction((tx) => applyDogPlanOn(tx, submissionInternalId, dogs));
}

async function applyDogPlanOn(client: PoolClient, submissionInternalId: number, dogs: DogPlan[]) {
    for (const dog of dogs) {
      if (!isUuid(dog.clientRef)) throw new Error("Each dog needs its own id. Nothing was changed.");
      const entryId = await upsertDogEntry(client, submissionInternalId, dog);
      if (dog.claimedDogPublicId) await recordClaim(client, entryId, dog.claimedDogPublicId);
      for (const clientFileKey of dog.files ?? []) {
        await client.query(
          `UPDATE videos SET dog_entry_id = $1, updated_at = now()
           WHERE submission_id = $2 AND client_file_key = $3`,
          [entryId, submissionInternalId, clientFileKey],
        );
      }
    }
}

async function upsertDogEntry(client: PoolClient, submissionId: number, dog: DogPlan) {
  const existing = await client.query<{ id: string }>(
    "SELECT id FROM dog_entries WHERE submission_id = $1 AND client_ref = $2",
    [submissionId, dog.clientRef],
  );
  if (existing.rows[0]) {
    const breedStatus = dog.breedReportedStatus ?? (dog.breedReported ? "provided" : "not_provided");
    const ageStatus = dog.ageMonthsStatus ?? (dog.ageMonths != null ? "provided" : "not_provided");
    const weightStatus = dog.weightKgStatus ?? (dog.weightKg != null ? "provided" : "not_provided");
    assertProvidedValue("breed", breedStatus, dog.breedReported);
    assertProvidedValue("age", ageStatus, dog.ageMonths);
    assertProvidedValue("weight", weightStatus, dog.weightKg);
    await client.query(
      `UPDATE dog_entries SET
         researcher_label = $2, breed_reported = $3, breed_reported_status = $4,
         age_months = $5, age_months_status = $6, weight_kg = $7, weight_kg_status = $8,
         claimed_dog_public_id = COALESCE($9, claimed_dog_public_id), notes = COALESCE($10, notes), updated_at = now()
       WHERE id = $1`,
      [
        existing.rows[0].id,
        dog.label ?? null,
        breedStatus === "provided" ? dog.breedReported : null,
        breedStatus,
        ageStatus === "provided" ? dog.ageMonths : null,
        ageStatus,
        weightStatus === "provided" ? dog.weightKg : null,
        weightStatus,
        dog.claimedDogPublicId ?? null,
        dog.notes ?? null,
      ],
    );
    return Number(existing.rows[0].id);
  }
  const created = await client.query<{ id: string }>(
    `INSERT INTO dogs (confirmed_breed) VALUES (NULL) RETURNING id`,
  );
  const dogId = created.rows[0]?.id;
  const breedStatus = dog.breedReportedStatus ?? (dog.breedReported ? "provided" : "not_provided");
  const ageStatus = dog.ageMonthsStatus ?? (dog.ageMonths != null ? "provided" : "not_provided");
  const weightStatus = dog.weightKgStatus ?? (dog.weightKg != null ? "provided" : "not_provided");
  assertProvidedValue("breed", breedStatus, dog.breedReported);
  assertProvidedValue("age", ageStatus, dog.ageMonths);
  assertProvidedValue("weight", weightStatus, dog.weightKg);
  const entry = await client.query<{ id: string }>(
    `INSERT INTO dog_entries (
       submission_id, dog_id, client_ref, researcher_label,
       breed_reported, breed_reported_status, age_months, age_months_status, weight_kg, weight_kg_status,
       claimed_dog_public_id, notes
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id`,
    [
      submissionId,
      dogId,
      dog.clientRef,
      dog.label ?? null,
      breedStatus === "provided" ? dog.breedReported : null,
      breedStatus,
      ageStatus === "provided" ? dog.ageMonths : null,
      ageStatus,
      weightStatus === "provided" ? dog.weightKg : null,
      weightStatus,
      dog.claimedDogPublicId ?? null,
      dog.notes ?? null,
    ],
  );
  return Number(entry.rows[0]?.id);
}

async function recordClaim(client: PoolClient, entryId: number, claimedPublicId: string) {
  const dog = await client.query<{ id: string }>("SELECT id FROM dogs WHERE public_id = $1", [claimedPublicId]);
  const candidateId = dog.rows[0]?.id;
  if (!candidateId) return;
  await client.query(
    `INSERT INTO dog_match_candidates (dog_entry_id, candidate_dog_id, signal, status)
     VALUES ($1, $2, 'claimed_id', 'pending')
     ON CONFLICT (dog_entry_id, candidate_dog_id) DO NOTHING`,
    [entryId, candidateId],
  );
}

export async function confirmDogLink(entryId: number, candidateDogId: number, actorId: number) {
  return withTransaction(async (client) => {
    const entry = await client.query<{ dog_id: string; submission_id: string }>(
      "SELECT dog_id, submission_id::text FROM dog_entries WHERE id = $1 FOR UPDATE",
      [entryId],
    );
    const provisional = entry.rows[0]?.dog_id;
    if (!provisional) throw new Error("The dog entry does not exist.");
    await client.query(
      `UPDATE dogs SET status = 'merged', merged_into_dog_id = $2, updated_at = now() WHERE id = $1 AND id <> $2`,
      [provisional, candidateDogId],
    );
    await client.query("UPDATE dog_entries SET dog_id = $2, updated_at = now() WHERE id = $1", [entryId, candidateDogId]);
    await client.query(
      `UPDATE dog_match_candidates SET status = 'confirmed', decided_by = $3, decided_at = now()
       WHERE dog_entry_id = $1 AND candidate_dog_id = $2`,
      [entryId, candidateDogId, actorId],
    );
    await client.query(
      `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, before, after)
       VALUES ('admin', $1, 'dog.link', 'dog_entry', $2, $3::jsonb, $4::jsonb)`,
      [String(actorId), String(entryId), JSON.stringify({ dogId: provisional }), JSON.stringify({ dogId: candidateDogId })],
    );
    await enqueueSheetSyncIfFinalized(Number(entry.rows[0]?.submission_id), client);
    return { provisionalDogId: Number(provisional), dogId: candidateDogId };
  });
}

export async function undoDogLink(entryId: number, actorId: number) {
  return withTransaction(async (client) => {
    const entry = await client.query<{ submission_id: string }>(
      "SELECT submission_id::text FROM dog_entries WHERE id = $1 FOR UPDATE",
      [entryId],
    );
    const audit = await client.query<{ before: { dogId?: number } | null }>(
      `SELECT before FROM audit_events
       WHERE action = 'dog.link' AND entity_type = 'dog_entry' AND entity_id = $1
       ORDER BY id DESC LIMIT 1`,
      [String(entryId)],
    );
    const previous = audit.rows[0]?.before?.dogId;
    if (!previous) throw new Error("There is no link to undo.");
    await client.query("UPDATE dog_entries SET dog_id = $2, updated_at = now() WHERE id = $1", [entryId, previous]);
    await client.query("UPDATE dogs SET status = 'active', merged_into_dog_id = NULL, updated_at = now() WHERE id = $1", [previous]);
    await client.query(
      `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, after)
       VALUES ('admin', $1, 'dog.unlink', 'dog_entry', $2, $3::jsonb)`,
      [String(actorId), String(entryId), JSON.stringify({ dogId: previous })],
    );
    if (entry.rows[0]?.submission_id) await enqueueSheetSyncIfFinalized(Number(entry.rows[0].submission_id), client);
  });
}

export async function effectivePermission(videoId: number) {
  const result = await getPool().query<{ code: string | null; allows: boolean | null }>(
    `SELECT COALESCE(v.usage_permission_code, s.default_usage_permission_code) AS code,
            p.allows_dataset_access AS allows
     FROM videos v
     JOIN submissions s ON s.id = v.submission_id
     LEFT JOIN usage_permission_types p ON p.code = COALESCE(v.usage_permission_code, s.default_usage_permission_code)
     WHERE v.id = $1`,
    [videoId],
  );
  const row = result.rows[0];
  return { code: row?.code ?? null, allowsDatasetAccess: row?.allows === true };
}

export async function updateDocumentMetadata(
  submissionId: number,
  clientFileKey: string,
  fields: { categoryCode?: string | null; description?: string | null },
) {
  const submission = await getPool().query<{ intake_status: string }>(
    "SELECT intake_status FROM submissions WHERE id = $1",
    [submissionId],
  );
  if (submission.rows[0]?.intake_status === "finalized") {
    throw new Error("This submission is finalized. Nothing was changed.");
  }
  if (fields.categoryCode) {
    const category = await getPool().query("SELECT code FROM document_categories WHERE code = $1 AND is_active", [fields.categoryCode]);
    if (!category.rowCount) throw new Error("The document category is not recognized. Nothing was changed.");
  }
  await getPool().query(
    `UPDATE documents
     SET category_code = $3, description = $4, updated_at = now()
     WHERE submission_id = $1 AND client_file_key = $2
       AND EXISTS (SELECT 1 FROM submissions s WHERE s.id = $1 AND s.intake_status <> 'finalized')`,
    [submissionId, clientFileKey, fields.categoryCode ?? null, fields.description ?? null],
  );
}

export async function softDeleteRecord(input: { kind: "video" | "document"; publicId: string; adminId: number }) {
  return withTransaction(async (client) => {
    const table = input.kind === "video" ? "videos" : "documents";
    const row = await client.query<{ id: string; submission_id: string }>(
      `UPDATE ${table} SET deleted_at = COALESCE(deleted_at, now()), updated_at = now()
       WHERE public_id = $1
       RETURNING id::text, submission_id::text`,
      [input.publicId],
    );
    if (!row.rows[0]) throw new Error("The record does not exist.");
    await client.query(
      `INSERT INTO audit_events (actor_type, actor_id, action, entity_type, entity_id, after)
       VALUES ('admin', $1, $2, $3, $4, $5::jsonb)`,
      [String(input.adminId), `${input.kind}.soft_delete`, input.kind, input.publicId, JSON.stringify({ deleted: true })],
    );
    await enqueueSheetSyncIfFinalized(Number(row.rows[0].submission_id), client);
    return { publicId: input.publicId };
  });
}

export async function updateVideoMetadata(
  submissionId: number,
  clientFileKey: string,
  fields: {
    recordedOn?: string | null;
    recordedOnStatus?: FieldStatus;
    surfaceCode?: string | null;
    surfaceStatus?: FieldStatus;
    gaitTypeCode?: string | null;
    gaitTypeStatus?: FieldStatus;
    cameraAngleCode?: string | null;
    cameraAngleStatus?: FieldStatus;
    isSlowMotion?: boolean | null;
    isSlowMotionStatus?: FieldStatus;
    movementDirectionCode?: string | null;
    movementDirectionStatus?: FieldStatus;
    visibleLimbs?: string | null;
    visibleLimbsStatus?: FieldStatus;
    wholeDogVisible?: boolean | null;
    wholeDogVisibleStatus?: FieldStatus;
    cameraPositionCode?: string | null;
    cameraPositionStatus?: FieldStatus;
    videoQualityCode?: string | null;
    videoQualityStatus?: FieldStatus;
    lightingCode?: string | null;
    lightingStatus?: FieldStatus;
    recordingDevice?: string | null;
    recordingDeviceStatus?: FieldStatus;
    notes?: string | null;
  },
) {
  const recordedStatus = fields.recordedOnStatus ?? null;
  const surfaceStatus = fields.surfaceStatus ?? null;
  const gaitStatus = fields.gaitTypeStatus ?? null;
  const angleStatus = fields.cameraAngleStatus ?? null;
  const slowStatus = fields.isSlowMotionStatus ?? null;
  const directionStatus = fields.movementDirectionStatus ?? null;
  const limbsStatus = fields.visibleLimbsStatus ?? null;
  const wholeDogStatus = fields.wholeDogVisibleStatus ?? null;
  const positionStatus = fields.cameraPositionStatus ?? null;
  const qualityStatus = fields.videoQualityStatus ?? null;
  const lightingStatus = fields.lightingStatus ?? null;
  const deviceStatus = fields.recordingDeviceStatus ?? null;
  const limbs = limbsStatus ? normalizedLimbs(limbsStatus, fields.visibleLimbs) : null;
  const device = deviceStatus === "provided" ? fields.recordingDevice?.trim() || null : null;
  const submission = await getPool().query<{ intake_status: string }>(
    "SELECT intake_status FROM submissions WHERE id = $1",
    [submissionId],
  );
  if (submission.rows[0]?.intake_status === "finalized") {
    throw new Error("This submission is finalized. Nothing was changed.");
  }
  if (recordedStatus) assertProvidedValue("recording date", recordedStatus, fields.recordedOn);
  if (surfaceStatus) assertProvidedValue("surface", surfaceStatus, fields.surfaceCode);
  if (gaitStatus) assertProvidedValue("gait", gaitStatus, fields.gaitTypeCode);
  if (angleStatus) assertProvidedValue("camera angle", angleStatus, fields.cameraAngleCode);
  if (slowStatus) assertProvidedValue("slow motion", slowStatus, fields.isSlowMotion);
  if (directionStatus) assertProvidedValue("movement direction", directionStatus, fields.movementDirectionCode);
  if (limbsStatus) assertProvidedValue("visible limbs", limbsStatus, limbs);
  if (wholeDogStatus) assertProvidedValue("whole dog visibility", wholeDogStatus, fields.wholeDogVisible);
  if (positionStatus) assertProvidedValue("camera position", positionStatus, fields.cameraPositionCode);
  if (qualityStatus) assertProvidedValue("video quality", qualityStatus, fields.videoQualityCode);
  if (lightingStatus) assertProvidedValue("lighting", lightingStatus, fields.lightingCode);
  if (deviceStatus) assertProvidedValue("recording device", deviceStatus, device);
  if (surfaceStatus) await assertKnownCode("surface_types", surfaceStatus, fields.surfaceCode);
  if (gaitStatus) await assertKnownCode("gait_types", gaitStatus, fields.gaitTypeCode);
  if (angleStatus) await assertKnownCode("camera_angles", angleStatus, fields.cameraAngleCode);
  if (directionStatus) await assertKnownCode("movement_directions", directionStatus, fields.movementDirectionCode);
  if (positionStatus) await assertKnownCode("camera_positions", positionStatus, fields.cameraPositionCode);
  if (qualityStatus) await assertKnownCode("video_qualities", qualityStatus, fields.videoQualityCode);
  if (lightingStatus) await assertKnownCode("lighting_conditions", lightingStatus, fields.lightingCode);
  await getPool().query(
    `UPDATE videos SET
       recorded_on = CASE WHEN $4::text IS NULL THEN recorded_on WHEN $4 = 'provided' THEN $3::date ELSE NULL END,
       recorded_on_status = COALESCE($4, recorded_on_status),
       surface_code = CASE WHEN $6::text IS NULL THEN surface_code WHEN $6 = 'provided' THEN $5 ELSE NULL END,
       surface_status = COALESCE($6, surface_status),
       gait_type_code = CASE WHEN $8::text IS NULL THEN gait_type_code WHEN $8 = 'provided' THEN $7 ELSE NULL END,
       gait_type_status = COALESCE($8, gait_type_status),
       camera_angle_code = CASE WHEN $10::text IS NULL THEN camera_angle_code WHEN $10 = 'provided' THEN $9 ELSE NULL END,
       camera_angle_status = COALESCE($10, camera_angle_status),
       is_slow_motion = CASE WHEN $12::text IS NULL THEN is_slow_motion WHEN $12 = 'provided' THEN $11::boolean ELSE NULL END,
       is_slow_motion_status = COALESCE($12, is_slow_motion_status),
       movement_direction_code = CASE WHEN $15::text IS NULL THEN movement_direction_code WHEN $15 = 'provided' THEN $14 ELSE NULL END,
       movement_direction_status = COALESCE($15, movement_direction_status),
       visible_limbs = CASE WHEN $17::text IS NULL THEN visible_limbs WHEN $17 = 'provided' THEN $16 ELSE NULL END,
       visible_limbs_status = COALESCE($17, visible_limbs_status),
       whole_dog_visible = CASE WHEN $19::text IS NULL THEN whole_dog_visible WHEN $19 = 'provided' THEN $18::boolean ELSE NULL END,
       whole_dog_visible_status = COALESCE($19, whole_dog_visible_status),
       camera_position_code = CASE WHEN $21::text IS NULL THEN camera_position_code WHEN $21 = 'provided' THEN $20 ELSE NULL END,
       camera_position_status = COALESCE($21, camera_position_status),
       video_quality_code = CASE WHEN $23::text IS NULL THEN video_quality_code WHEN $23 = 'provided' THEN $22 ELSE NULL END,
       video_quality_status = COALESCE($23, video_quality_status),
       lighting_code = CASE WHEN $25::text IS NULL THEN lighting_code WHEN $25 = 'provided' THEN $24 ELSE NULL END,
       lighting_status = COALESCE($25, lighting_status),
       recording_device = CASE WHEN $27::text IS NULL THEN recording_device WHEN $27 = 'provided' THEN $26 ELSE NULL END,
       recording_device_status = COALESCE($27, recording_device_status),
       notes = COALESCE($13, notes), updated_at = now()
     WHERE submission_id = $1 AND client_file_key = $2
       AND EXISTS (SELECT 1 FROM submissions s WHERE s.id = $1 AND s.intake_status <> 'finalized')`,
    [
      submissionId,
      clientFileKey,
      fields.recordedOn ?? null,
      recordedStatus,
      fields.surfaceCode ?? null,
      surfaceStatus,
      fields.gaitTypeCode ?? null,
      gaitStatus,
      fields.cameraAngleCode ?? null,
      angleStatus,
      fields.isSlowMotion ?? null,
      slowStatus,
      fields.notes ?? null,
      fields.movementDirectionCode ?? null,
      directionStatus,
      limbs,
      limbsStatus,
      fields.wholeDogVisible ?? null,
      wholeDogStatus,
      fields.cameraPositionCode ?? null,
      positionStatus,
      fields.videoQualityCode ?? null,
      qualityStatus,
      fields.lightingCode ?? null,
      lightingStatus,
      device,
      deviceStatus,
    ],
  );
}

export async function replaceSubmissionContributors(
  submissionId: number,
  contributors: { fullName: string; email?: string | null; role: string }[],
) {
  const submission = await getPool().query<{ intake_status: string }>(
    "SELECT intake_status FROM submissions WHERE id = $1",
    [submissionId],
  );
  if (submission.rows[0]?.intake_status === "finalized") {
    throw new Error("This submission is finalized. Nothing was changed.");
  }
  const roles = new Set(["principal_investigator", "contributor", "research_assistant"]);
  await getPool().query("DELETE FROM submission_contributors WHERE submission_id = $1", [submissionId]);
  for (const contributor of contributors) {
    const fullName = contributor.fullName.trim();
    if (!fullName) continue;
    if (!roles.has(contributor.role)) {
      throw new Error("Each additional researcher needs a name and a recognized role. Nothing was changed.");
    }
    await getPool().query(
      `INSERT INTO submission_contributors (submission_id, full_name, email, role)
       VALUES ($1, $2, $3, $4)`,
      [submissionId, fullName, contributor.email?.trim() || null, contributor.role],
    );
  }
}
