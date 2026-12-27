import { getPool } from "@/server/db/pool";

export type SubmissionSearch = {
  q?: string;
  status?: string;
  organization?: string;
  from?: string;
  to?: string;
  before?: string;
  limit?: number;
};

export async function searchSubmissions(filter: SubmissionSearch) {
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 100);
  const result = await getPool().query(
    `SELECT s.public_id, s.intake_status, s.created_at, COALESCE(consent.accepted_name, r.full_name) AS full_name, r.email::text AS email, o.name AS organization,
            (SELECT COUNT(*) FROM videos v WHERE v.submission_id = s.id AND v.deleted_at IS NULL)::int AS video_count,
            (SELECT COUNT(*) FROM documents d WHERE d.submission_id = s.id AND d.deleted_at IS NULL)::int AS document_count
     FROM submissions s
     JOIN researchers r ON r.id = s.researcher_id
     JOIN organizations o ON o.id = s.organization_id
     LEFT JOIN consent_records consent ON consent.submission_id = s.id
     WHERE ($1::text IS NULL OR s.intake_status = $1)
       AND ($2::text IS NULL OR o.name ILIKE '%' || $2 || '%')
       AND ($3::timestamptz IS NULL OR s.created_at >= $3::timestamptz)
       AND ($4::text IS NULL OR s.created_at < ($4::date + interval '1 day'))
       AND (
         $5::text IS NULL
         OR s.public_id ILIKE '%' || $5 || '%'
         OR r.email::text ILIKE '%' || $5 || '%'
         OR r.full_name ILIKE '%' || $5 || '%'
         OR consent.accepted_name ILIKE '%' || $5 || '%'
         OR o.name ILIKE '%' || $5 || '%'
         OR EXISTS (SELECT 1 FROM videos v WHERE v.submission_id = s.id AND v.public_id ILIKE '%' || $5 || '%')
         OR EXISTS (SELECT 1 FROM documents d WHERE d.submission_id = s.id AND d.public_id ILIKE '%' || $5 || '%')
         OR EXISTS (
           SELECT 1 FROM dog_entries de JOIN dogs ON dogs.id = de.dog_id
           WHERE de.submission_id = s.id AND dogs.public_id ILIKE '%' || $5 || '%'
         )
       )
       AND ($6::text IS NULL OR s.id < (SELECT id FROM submissions WHERE public_id = $6))
     ORDER BY s.id DESC
     LIMIT $7`,
    [empty(filter.status), empty(filter.organization), empty(filter.from), empty(filter.to), empty(filter.q), empty(filter.before), limit + 1],
  );
  const rows = result.rows.slice(0, limit);
  const next = result.rows.length > limit ? String(rows[rows.length - 1]?.public_id ?? "") : null;
  return { rows, next };
}

export async function submissionDetail(publicId: string) {
  const submission = await getPool().query(
    `SELECT s.public_id, s.intake_status, s.created_at, s.notes, s.field_of_research, s.research_details,
            COALESCE(c.accepted_name, r.full_name) AS full_name, r.email::text AS email, o.name AS organization,
            c.accepted_at, cv.version_label,
            (SELECT COUNT(*) FROM usage_permission_types
              WHERE is_active AND disposition IN ('granted', 'denied', 'limited') AND code !~* '^(placeholder|example)')::int AS configured_permissions
     FROM submissions s
     JOIN researchers r ON r.id = s.researcher_id
     JOIN organizations o ON o.id = s.organization_id
     LEFT JOIN consent_records c ON c.submission_id = s.id
     LEFT JOIN consent_versions cv ON cv.id = c.consent_version_id
     WHERE s.public_id = $1`,
    [publicId],
  );
  if (!submission.rows[0]) return null;
  const id = await getPool().query<{ id: string }>("SELECT id::text FROM submissions WHERE public_id = $1", [publicId]);
  const submissionId = id.rows[0]?.id;
  const [dogs, videos, documents, archives, uploads, sync, contributors] = await Promise.all([
    getPool().query(
      `SELECT de.id::text AS entry_id, dogs.public_id, de.researcher_label, de.claimed_dog_public_id, dogs.status,
              de.breed_reported, de.breed_reported_status, de.age_months, de.age_months_status,
              de.weight_kg, de.weight_kg_status, de.notes,
              COALESCE((
                SELECT string_agg(cd.public_id, ', ')
                FROM dog_match_candidates mc
                JOIN dogs cd ON cd.id = mc.candidate_dog_id
                WHERE mc.dog_entry_id = de.id AND mc.status = 'pending'
              ), '') AS pending_candidates
       FROM dog_entries de JOIN dogs ON dogs.id = de.dog_id WHERE de.submission_id = $1 ORDER BY de.id`,
      [submissionId],
    ),
    getPool().query(
      `SELECT v.public_id, v.review_status, v.organization_status, v.archive_entry_path,
              v.recorded_on, v.recorded_on_status, v.surface_code, v.surface_status,
              v.camera_angle_code, v.camera_angle_status, v.gait_type_code, v.gait_type_status,
              v.is_slow_motion, v.is_slow_motion_status, v.usage_permission_status,
              v.movement_direction_code, v.movement_direction_status, v.visible_limbs, v.visible_limbs_status,
              v.whole_dog_visible, v.whole_dog_visible_status, v.camera_position_code, v.camera_position_status,
              v.video_quality_code, v.video_quality_status, v.lighting_code, v.lighting_status,
              v.recording_device, v.recording_device_status, dogs.public_id AS dog_public_id,
              so.original_filename, so.stored_name, so.sha256, so.provider_object_id, so.status AS storage_status,
              tm.status AS technical_status
       FROM videos v
       LEFT JOIN storage_objects so ON so.id = v.storage_object_id
       LEFT JOIN dog_entries de ON de.id = v.dog_entry_id
       LEFT JOIN dogs ON dogs.id = de.dog_id
       LEFT JOIN video_technical_metadata tm ON tm.video_id = v.id
       WHERE v.submission_id = $1 AND v.deleted_at IS NULL ORDER BY v.id`,
      [submissionId],
    ),
    getPool().query(
      `SELECT d.public_id, so.original_filename FROM documents d
       LEFT JOIN storage_objects so ON so.id = d.storage_object_id
       WHERE d.submission_id = $1 AND d.deleted_at IS NULL ORDER BY d.id`,
      [submissionId],
    ),
    getPool().query(
      `SELECT a.id::text, a.status, so.original_filename FROM archives a
       LEFT JOIN storage_objects so ON so.id = a.storage_object_id WHERE a.submission_id = $1 ORDER BY a.id`,
      [submissionId],
    ),
    getPool().query(
      `SELECT id::text, original_filename, status, uploaded_bytes::text, planned_size::text, last_error
       FROM upload_sessions WHERE submission_id = $1 AND status IN ('failed', 'uploading', 'reserved', 'expired') ORDER BY created_at`,
      [submissionId],
    ),
    getPool().query(
      `SELECT tab, status, last_error, last_synced_at FROM sheet_sync_state WHERE entity_type = 'submission' AND entity_id = $1`,
      [submissionId],
    ),
    getPool().query(
      `SELECT full_name, email::text AS email, role FROM submission_contributors WHERE submission_id = $1 ORDER BY id`,
      [submissionId],
    ),
  ]);
  return {
    submission: submission.rows[0],
    dogs: dogs.rows,
    videos: videos.rows,
    documents: documents.rows,
    archives: archives.rows,
    uploads: uploads.rows,
    sync: sync.rows,
    contributors: contributors.rows,
  };
}

function empty(value?: string) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}
