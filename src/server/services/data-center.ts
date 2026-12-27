import { getPool } from "@/server/db/pool";
import { grantAllows } from "@/server/services/access";
import { portalShareAllows } from "@/server/services/shares";
import type { DataCenterScope } from "@/server/services/data-center-access";
import { isHistoricalProvider } from "@/server/storage/download";

export type DataCenterFilter = {
  q?: string;
  collection?: string;
  organizationId?: number;
  kind?: string;
  accountEmail?: string;
  admin?: boolean;
  cameraAngle?: string;
  gait?: string;
  breed?: string;
  status?: string;
  dog?: string;
  scope?: DataCenterScope;
};

export async function listCollections() {
  const result = await getPool().query<{ code: string; label: string; sort_order: number }>(
    "SELECT code, label, sort_order FROM data_collections ORDER BY sort_order",
  );
  return result.rows;
}

export async function listDataCenterFiles(filter: DataCenterFilter) {
  const values: unknown[] = [];
  const where = ["files.deleted_at IS NULL"];
  applyScope(filter, values, where);
  if (filter.collection) {
    values.push(filter.collection);
    where.push(`s.collection_code = $${values.length}`);
  }
  if (filter.kind === "owner" || filter.kind === "research") {
    values.push(filter.kind);
    where.push(`s.submission_kind = $${values.length}`);
  }
  if (filter.organizationId) {
    values.push(filter.organizationId);
    where.push(`s.organization_id = $${values.length}`);
  }
  if (filter.cameraAngle) {
    values.push(filter.cameraAngle);
    where.push(`(v.camera_angle_code = $${values.length} OR ai.camera_angle = $${values.length} OR rev.human_camera_angle = $${values.length})`);
  }
  if (filter.gait) {
    values.push(filter.gait);
    where.push(`(v.gait_type_code = $${values.length} OR ai.gait = $${values.length} OR rev.human_gait = $${values.length})`);
  }
  if (filter.breed?.trim()) {
    values.push(`%${filter.breed.trim()}%`);
    where.push(`(de.breed_reported ILIKE $${values.length} OR od.breed ILIKE $${values.length})`);
  }
  if (filter.status) {
    values.push(filter.status);
    where.push(`(s.intake_status = $${values.length} OR v.review_status = $${values.length})`);
  }
  if (filter.dog?.trim()) {
    values.push(`%${filter.dog.trim()}%`);
    where.push(`(dogs.public_id ILIKE $${values.length} OR de.researcher_label ILIKE $${values.length} OR od.dog_name ILIKE $${values.length})`);
  }
  if (filter.q?.trim()) {
    values.push(`%${filter.q.trim()}%`);
    where.push(`(
      files.public_id ILIKE $${values.length}
      OR so.original_filename ILIKE $${values.length}
      OR s.public_id ILIKE $${values.length}
      OR o.name ILIKE $${values.length}
      OR de.breed_reported ILIKE $${values.length}
      OR od.dog_name ILIKE $${values.length}
      OR dogs.public_id ILIKE $${values.length}
    )`);
  }
  const result = await getPool().query(
    `SELECT files.public_id, files.kind, so.original_filename, so.size_bytes::text AS size_bytes, so.mime_type, so.provider,
            s.public_id AS submission_id, s.collection_code, s.submission_kind, s.storage_custody, s.intake_status, s.created_at,
            o.name AS organization_name, r.full_name, r.email::text AS email,
            v.review_status, v.camera_angle_code, v.gait_type_code, de.breed_reported,
            ai.camera_angle AS ai_camera_angle, ai.gait AS ai_gait, ai.overall_confidence, ai.confidence_band,
            rev.review_status AS classification_review, rev.human_camera_angle, rev.human_gait
     FROM (
       SELECT public_id, submission_id, storage_object_id, deleted_at, dog_entry_id, 'video'::text AS kind FROM videos
       UNION ALL
       SELECT public_id, submission_id, storage_object_id, deleted_at, NULL::bigint AS dog_entry_id, 'document'::text AS kind FROM documents
     ) files
     JOIN storage_objects so ON so.id = files.storage_object_id
     JOIN submissions s ON s.id = files.submission_id
     JOIN organizations o ON o.id = s.organization_id
     JOIN researchers r ON r.id = s.researcher_id
     LEFT JOIN videos v ON v.public_id = files.public_id AND files.kind = 'video'
     LEFT JOIN dog_entries de ON de.id = files.dog_entry_id
     LEFT JOIN dogs ON dogs.id = de.dog_id
     LEFT JOIN owner_submission_details od ON od.submission_id = s.id
     LEFT JOIN LATERAL (
       SELECT camera_angle, gait, overall_confidence, confidence_band
       FROM video_ai_analyses
       WHERE video_id = v.id AND status = 'succeeded'
       ORDER BY id DESC LIMIT 1
     ) ai ON true
     LEFT JOIN video_classification_reviews rev ON rev.video_id = v.id
     WHERE ${where.join(" AND ")}
     ORDER BY s.created_at DESC, files.public_id
     LIMIT 500`,
    values,
  );
  return result.rows.map((row) => ({
    ...row,
    availability: isHistoricalProvider(row.provider) ? "historical" : row.size_bytes ? "available" : "missing",
  }));
}

export async function videoDetail(publicId: string, scope: DataCenterScope | { admin?: boolean; accountEmail?: string }) {
  const result = await getPool().query(
    `SELECT v.public_id, v.review_status, v.recorded_on, v.recorded_on_status, v.camera_angle_code, v.camera_angle_status,
            v.gait_type_code, v.gait_type_status, v.is_slow_motion, v.is_slow_motion_status, v.surface_code, v.surface_status,
            so.original_filename, so.size_bytes::text AS size_bytes, so.mime_type, so.provider, so.provider_object_id,
            s.public_id AS submission_id, s.intake_status, s.collection_code, s.submission_kind, s.storage_custody,
            o.name AS organization_name, r.email::text AS email, r.full_name,
            de.breed_reported, de.breed_reported_status, de.age_months, de.age_months_status, de.weight_kg, de.weight_kg_status,
            dogs.public_id AS dog_id, od.dog_name, od.breed AS owner_breed, od.age_text, od.weight_text,
            tm.duration_ms, tm.width, tm.height, tm.fps_average, tm.video_codec,
            ai.id AS analysis_id, ai.camera_angle AS ai_camera_angle, ai.gait AS ai_gait, ai.dog_visibility, ai.quality AS ai_quality,
            ai.overall_confidence, ai.confidence_band, ai.reason, ai.model_id, ai.model_version, ai.sample_timestamps_ms, ai.status AS ai_status,
            rev.review_status AS classification_review, rev.human_camera_angle, rev.human_gait, rev.notes AS classification_notes
     FROM videos v
     JOIN submissions s ON s.id = v.submission_id
     JOIN organizations o ON o.id = s.organization_id
     JOIN researchers r ON r.id = s.researcher_id
     LEFT JOIN storage_objects so ON so.id = v.storage_object_id
     LEFT JOIN dog_entries de ON de.id = v.dog_entry_id
     LEFT JOIN dogs ON dogs.id = de.dog_id
     LEFT JOIN owner_submission_details od ON od.submission_id = s.id
     LEFT JOIN video_technical_metadata tm ON tm.video_id = v.id
     LEFT JOIN LATERAL (
       SELECT * FROM video_ai_analyses WHERE video_id = v.id ORDER BY id DESC LIMIT 1
     ) ai ON true
     LEFT JOIN video_classification_reviews rev ON rev.video_id = v.id
     WHERE v.public_id = $1 AND v.deleted_at IS NULL`,
    [publicId],
  );
  const row = result.rows[0];
  if (!row) return null;
  if (!(await canAccessFile(normalizeScope(scope), {
    email: String(row.email),
    submissionId: String(row.submission_id),
    dogId: row.dog_id ? String(row.dog_id) : null,
    reviewStatus: row.review_status ? String(row.review_status) : null,
    kind: "video",
  }))) {
    return null;
  }
  return {
    ...row,
    availability: isHistoricalProvider(row.provider) ? "historical" : row.provider_object_id ? "available" : "missing",
  };
}

export async function documentDetail(publicId: string, scope: DataCenterScope) {
  const result = await getPool().query(
    `SELECT d.public_id, so.original_filename, so.size_bytes::text AS size_bytes, so.mime_type, so.provider, so.provider_object_id,
            s.public_id AS submission_id, s.collection_code, r.email::text AS email, o.name AS organization_name
     FROM documents d
     JOIN submissions s ON s.id = d.submission_id
     JOIN organizations o ON o.id = s.organization_id
     JOIN researchers r ON r.id = s.researcher_id
     LEFT JOIN storage_objects so ON so.id = d.storage_object_id
     WHERE d.public_id = $1 AND d.deleted_at IS NULL`,
    [publicId],
  );
  const row = result.rows[0];
  if (!row) return null;
  const approved = row.collection_code === "approved";
  if (!(await canAccessFile(scope, {
    email: String(row.email),
    submissionId: String(row.submission_id),
    dogId: null,
    reviewStatus: approved ? "approved" : null,
    kind: "document",
  }))) {
    return null;
  }
  return {
    ...row,
    availability: isHistoricalProvider(row.provider) ? "historical" : row.provider_object_id ? "available" : "missing",
  };
}

export async function organizationIdForEmail(email: string) {
  const result = await getPool().query<{ organization_id: string }>(
    `SELECT s.organization_id::text
     FROM submissions s JOIN researchers r ON r.id = s.researcher_id
     WHERE lower(r.email::text) = $1
     ORDER BY s.id DESC LIMIT 1`,
    [email.trim().toLowerCase()],
  );
  return result.rows[0] ? Number(result.rows[0].organization_id) : null;
}

export function unknownText(status: string | null | undefined, value: unknown) {
  if (status === "unknown") return "Unknown";
  if (status === "not_applicable") return "Not applicable";
  if (status !== "provided" || value == null || value === "") return "Not provided";
  return String(value);
}

function applyScope(filter: DataCenterFilter, values: unknown[], where: string[]) {
  const scope = filter.scope ?? legacyScope(filter);
  if (!scope) {
    where.push("FALSE");
    return;
  }
  if (scope.kind === "all") return;
  if (scope.kind === "portal") {
    values.push(scope.email.trim().toLowerCase());
    const emailIdx = values.length;
    values.push(scope.accountId);
    const accountIdx = values.length;
    where.push(`(
      lower(r.email::text) = $${emailIdx}
      OR EXISTS (
        SELECT 1 FROM dataset_shares sh
        WHERE sh.portal_account_id = $${accountIdx}
          AND sh.revoked_at IS NULL
          AND (sh.expires_at IS NULL OR sh.expires_at > now())
          AND (
            (files.kind = 'video' AND v.review_status = 'approved')
            OR (files.kind = 'document' AND s.collection_code = 'approved')
          )
          AND (
            sh.scope_type = 'all_approved'
            OR (sh.scope_type = 'submission' AND sh.scope_id = s.public_id)
            OR (sh.scope_type = 'dog' AND sh.scope_id IS NOT NULL AND sh.scope_id = dogs.public_id)
          )
      )
    )`);
    return;
  }
  values.push(scope.userId);
  const userIdx = values.length;
  where.push(`(
    files.kind = 'video'
    AND v.review_status = 'approved'
    AND EXISTS (
      SELECT 1 FROM usage_permission_types p
      WHERE p.code = COALESCE(v.usage_permission_code, s.default_usage_permission_code)
        AND p.allows_dataset_access = true
    )
    AND EXISTS (
      SELECT 1 FROM access_grants g
      WHERE g.user_id = $${userIdx}
        AND g.revoked_at IS NULL
        AND (g.expires_at IS NULL OR g.expires_at > now())
        AND (
          g.scope_type = 'all_approved'
          OR (g.scope_type = 'submission' AND g.scope_id = s.public_id)
          OR (g.scope_type = 'dog' AND g.scope_id IS NOT NULL AND g.scope_id = dogs.public_id)
        )
    )
  )`);
}

function legacyScope(filter: DataCenterFilter): DataCenterScope | null {
  if (filter.admin) return { kind: "all", adminId: 0 };
  if (filter.accountEmail) return { kind: "portal", email: filter.accountEmail, accountId: 0 };
  return null;
}

function normalizeScope(scope: DataCenterScope | { admin?: boolean; accountEmail?: string }): DataCenterScope | null {
  if ("kind" in scope) return scope;
  return legacyScope(scope);
}

async function canAccessFile(
  scope: DataCenterScope | null,
  file: { email: string; submissionId: string; dogId: string | null; reviewStatus: string | null; kind: "video" | "document" },
) {
  if (!scope) return false;
  if (scope.kind === "all") return true;
  if (scope.kind === "portal") {
    if (file.email.trim().toLowerCase() === scope.email.trim().toLowerCase()) return true;
    return portalShareAllows(scope.accountId, {
      submissionId: file.submissionId,
      dogId: file.dogId,
      approved: file.reviewStatus === "approved",
    });
  }
  if (file.kind !== "video" || file.reviewStatus !== "approved") return false;
  return grantAllows(scope.userId, { submission_public_id: file.submissionId, dog_public_id: file.dogId });
}
