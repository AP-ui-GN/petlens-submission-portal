import { createHmac, timingSafeEqual } from "node:crypto";
import { getPool } from "@/server/db/pool";
import { dataKey } from "@/server/security/secret";

export type VideoFilter = {
  breed?: string;
  gaitType?: string;
  surface?: string;
  reviewStatus?: string;
  submission?: string;
  limit?: number;
  cursor?: string;
  datasetOnly?: boolean;
  accessUserId?: number;
};

export async function listVideos(filter: VideoFilter, includePii: boolean) {
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
  const cursor = filter.cursor ? Number(Buffer.from(filter.cursor, "base64url").toString("utf8")) : 0;
  const result = await getPool().query(
    `SELECT v.id, v.public_id, s.public_id AS submission_public_id, dogs.public_id AS dog_public_id,
            so.original_filename, so.size_bytes, so.mime_type, so.status AS upload_status, so.sha256,
            v.review_status, v.recorded_on, v.recorded_on_status, v.surface_code, v.surface_status,
            v.camera_angle_code, v.camera_angle_status, v.gait_type_code, v.gait_type_status,
            v.is_slow_motion, v.is_slow_motion_status, v.usage_permission_code, v.usage_permission_status,
            v.movement_direction_code, v.movement_direction_status, v.visible_limbs, v.visible_limbs_status,
            v.whole_dog_visible, v.whole_dog_visible_status, v.camera_position_code, v.camera_position_status,
            v.video_quality_code, v.video_quality_status, v.lighting_code, v.lighting_status,
            v.recording_device, v.recording_device_status,
            de.breed_reported, de.breed_reported_status, de.age_months, de.age_months_status, de.weight_kg, de.weight_kg_status, de.notes AS dog_notes,
            (SELECT string_agg(c.full_name || ' (' || replace(c.role, '_', ' ') || ')', '; ' ORDER BY c.id)
               FROM submission_contributors c WHERE c.submission_id = s.id) AS contributors,
            tech.duration_ms, tech.width, tech.height, tech.fps_average, so.provider_object_id,
            r.email, COALESCE(consent.accepted_name, r.full_name) AS full_name
     FROM videos v
     JOIN submissions s ON s.id = v.submission_id
     JOIN researchers r ON r.id = s.researcher_id
     LEFT JOIN consent_records consent ON consent.submission_id = s.id
     LEFT JOIN dog_entries de ON de.id = v.dog_entry_id
     LEFT JOIN dogs ON dogs.id = de.dog_id
     LEFT JOIN storage_objects so ON so.id = v.storage_object_id
     LEFT JOIN video_technical_metadata tech ON tech.video_id = v.id
     LEFT JOIN usage_permission_types p ON p.code = COALESCE(v.usage_permission_code, s.default_usage_permission_code)
     WHERE v.deleted_at IS NULL AND v.id > $1
       AND ($2::text IS NULL OR de.breed_reported = $2)
       AND ($3::text IS NULL OR v.gait_type_code = $3)
       AND ($4::text IS NULL OR v.surface_code = $4)
       AND ($5::text IS NULL OR v.review_status = $5)
       AND ($6::text IS NULL OR s.public_id = $6)
       AND ($8::boolean = false OR (v.review_status = 'approved' AND p.allows_dataset_access IS TRUE))
       AND ($9::bigint IS NULL OR EXISTS (
         SELECT 1 FROM access_grants g
         WHERE g.user_id = $9 AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now())
           AND (
             g.scope_type = 'all_approved'
             OR (g.scope_type = 'submission' AND g.scope_id = s.public_id)
             OR (g.scope_type = 'dog' AND g.scope_id = dogs.public_id)
           )
       ))
     ORDER BY v.id
     LIMIT $7`,
    [
      cursor,
      filter.breed ?? null,
      filter.gaitType ?? null,
      filter.surface ?? null,
      filter.reviewStatus ?? null,
      filter.submission ?? null,
      limit + 1,
      filter.datasetOnly === true,
      filter.accessUserId ?? null,
    ],
  );
  const page = result.rows.slice(0, limit);
  const next = result.rows.length > limit ? Buffer.from(String(page[page.length - 1]?.id ?? "")).toString("base64url") : null;
  return {
    data: page.map((row) => videoJson(row, includePii)),
    next_cursor: next,
  };
}

export function videoJson(row: Record<string, unknown>, includePii: boolean) {
  const body: Record<string, unknown> = {
    id: row.public_id,
    submission_id: row.submission_public_id,
    dog_id: row.dog_public_id,
    original_filename: row.original_filename,
    size_bytes: row.size_bytes == null ? null : Number(row.size_bytes),
    review_status: row.review_status,
    upload_status: row.upload_status,
    recorded_on: field(row.recorded_on_status, row.recorded_on),
    surface: field(row.surface_status, row.surface_code),
    camera_angle: field(row.camera_angle_status, row.camera_angle_code),
    gait_type: field(row.gait_type_status, row.gait_type_code),
    is_slow_motion: field(row.is_slow_motion_status, row.is_slow_motion),
    movement_direction: field(row.movement_direction_status, row.movement_direction_code),
    visible_limbs: field(row.visible_limbs_status, row.visible_limbs),
    whole_dog_visible: field(row.whole_dog_visible_status, row.whole_dog_visible),
    camera_position: field(row.camera_position_status, row.camera_position_code),
    video_quality: field(row.video_quality_status, row.video_quality_code),
    lighting: field(row.lighting_status, row.lighting_code),
    recording_device: field(row.recording_device_status, row.recording_device),
    usage_permission: field(row.usage_permission_status, row.usage_permission_code),
    breed: field(row.breed_reported_status, row.breed_reported),
    age_months: field(row.age_months_status, row.age_months),
    weight_kg: field(row.weight_kg_status, row.weight_kg),
    dog_notes: row.dog_notes ?? null,
    duration_ms: row.duration_ms == null ? null : Number(row.duration_ms),
    width: row.width == null ? null : Number(row.width),
    height: row.height == null ? null : Number(row.height),
    fps_average: row.fps_average == null ? null : Number(row.fps_average),
    drive_file_id: row.provider_object_id ?? null,
    sha256: row.sha256 ? Buffer.from(row.sha256 as Buffer).toString("hex") : null,
  };
  if (includePii) {
    body.researcher = { name: row.full_name, email: row.email };
    body.additional_researchers = row.contributors ?? null;
  }
  return body;
}

function field(status: unknown, value: unknown) {
  return { status: status ?? "not_provided", value: status === "provided" ? value : null };
}

const CSV_HEADER = [
  "id", "submission_id", "dog_id", "original_filename", "size_bytes", "review_status",
  "recorded_on", "recorded_on_status", "camera_angle", "camera_angle_status", "gait_type", "gait_type_status",
  "surface", "surface_status", "is_slow_motion", "is_slow_motion_status",
  "movement_direction", "movement_direction_status", "visible_limbs", "visible_limbs_status",
  "whole_dog_visible", "whole_dog_visible_status", "camera_position", "camera_position_status",
  "video_quality", "video_quality_status", "lighting", "lighting_status",
  "recording_device", "recording_device_status",
  "breed", "breed_status", "age_months", "age_months_status", "weight_kg", "weight_kg_status", "dog_notes",
  "duration_ms", "width", "height", "fps_average", "drive_file_id",
];

export function videosToCsv(rows: Array<Record<string, unknown>>, includePii = false) {
  const header = includePii ? [...CSV_HEADER, "additional_researchers"] : CSV_HEADER;
  return [header.join(","), ...rows.map((row) => csvLine(row, includePii))].join("\n");
}

function csvLine(row: Record<string, unknown>, includePii = false) {
  const recorded = row.recorded_on as { status?: unknown; value?: unknown } | undefined;
  const angle = row.camera_angle as { status?: unknown; value?: unknown } | undefined;
  const gait = row.gait_type as { status?: unknown; value?: unknown } | undefined;
  const surface = row.surface as { status?: unknown; value?: unknown } | undefined;
  const slow = row.is_slow_motion as { status?: unknown; value?: unknown } | undefined;
  const breed = row.breed as { status?: unknown; value?: unknown } | undefined;
  const age = row.age_months as { status?: unknown; value?: unknown } | undefined;
  const weight = row.weight_kg as { status?: unknown; value?: unknown } | undefined;
  return [
    row.id,
    row.submission_id,
    row.dog_id,
    row.original_filename,
    row.size_bytes,
    row.review_status,
    recorded?.value,
    recorded?.status,
    angle?.value,
    angle?.status,
    gait?.value,
    gait?.status,
    surface?.value,
    surface?.status,
    slow?.value,
    slow?.status,
    (row.movement_direction as { value?: unknown } | undefined)?.value,
    (row.movement_direction as { status?: unknown } | undefined)?.status,
    (row.visible_limbs as { value?: unknown } | undefined)?.value,
    (row.visible_limbs as { status?: unknown } | undefined)?.status,
    (row.whole_dog_visible as { value?: unknown } | undefined)?.value,
    (row.whole_dog_visible as { status?: unknown } | undefined)?.status,
    (row.camera_position as { value?: unknown } | undefined)?.value,
    (row.camera_position as { status?: unknown } | undefined)?.status,
    (row.video_quality as { value?: unknown } | undefined)?.value,
    (row.video_quality as { status?: unknown } | undefined)?.status,
    (row.lighting as { value?: unknown } | undefined)?.value,
    (row.lighting as { status?: unknown } | undefined)?.status,
    (row.recording_device as { value?: unknown } | undefined)?.value,
    (row.recording_device as { status?: unknown } | undefined)?.status,
    breed?.value,
    breed?.status,
    age?.value,
    age?.status,
    weight?.value,
    weight?.status,
    row.dog_notes,
    row.duration_ms,
    row.width,
    row.height,
    row.fps_average,
    row.drive_file_id,
    ...(includePii ? [row.additional_researchers] : []),
  ]
    .map((value) => csvCell(value))
    .join(",");
}

/** Pages through every matching video. Each page stays within the API page size. */
export async function streamVideosCsv(
  filter: VideoFilter,
  includePii: boolean,
  write: (chunk: string) => void,
) {
  write(`${(includePii ? [...CSV_HEADER, "additional_researchers"] : CSV_HEADER).join(",")}\n`);
  let cursor: string | undefined;
  let rows = 0;
  for (;;) {
    const page = await listVideos({ ...filter, limit: 500, cursor }, includePii);
    for (const row of page.data) {
      write(`${csvLine(row as Record<string, unknown>, includePii)}\n`);
      rows += 1;
    }
    if (!page.next_cursor) break;
    cursor = page.next_cursor;
  }
  return rows;
}

export function csvCell(value: unknown) {
  const text = value == null ? "" : String(value);
  const guarded = /^[=+\-@]/.test(text) ? `'${text}` : text;
  if (/[",\n]/.test(guarded)) return `"${guarded.replaceAll('"', '""')}"`;
  return guarded;
}

export function signDownload(videoPublicId: string, principal: string, ttlSeconds = 300) {
  const expiresAt = Date.now() + ttlSeconds * 1000;
  const payload = Buffer.from(JSON.stringify({ videoPublicId, principal, expiresAt })).toString("base64url");
  const signature = createHmac("sha256", dataKey()).update(payload).digest("base64url");
  return { token: `${payload}.${signature}`, expiresAt: new Date(expiresAt).toISOString() };
}

export function readDownloadToken(token: string) {
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = createHmac("sha256", dataKey()).update(payload).digest("base64url");
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { videoPublicId: string; principal: string; expiresAt: number };
  if (parsed.expiresAt < Date.now()) return null;
  return parsed;
}

export async function datasetVideoAllowed(publicId: string, scope: { allApproved?: boolean; submissionId?: string; dogId?: string }) {
  const result = await getPool().query<{
    id: string;
    review_status: string;
    allows: boolean | null;
    submission_public_id: string;
    dog_public_id: string | null;
    provider_object_id: string | null;
    original_filename: string | null;
    size_bytes: string | null;
    status: string | null;
  }>(
    `SELECT v.id::text, v.review_status, p.allows_dataset_access AS allows, s.public_id AS submission_public_id,
            dogs.public_id AS dog_public_id, so.provider_object_id, so.original_filename, so.size_bytes::text, so.status
     FROM videos v
     JOIN submissions s ON s.id = v.submission_id
     LEFT JOIN usage_permission_types p ON p.code = COALESCE(v.usage_permission_code, s.default_usage_permission_code)
     LEFT JOIN dog_entries de ON de.id = v.dog_entry_id
     LEFT JOIN dogs ON dogs.id = de.dog_id
     LEFT JOIN storage_objects so ON so.id = v.storage_object_id
     WHERE v.public_id = $1 AND v.deleted_at IS NULL`,
    [publicId],
  );
  const row = result.rows[0];
  if (!row || row.review_status !== "approved" || row.allows !== true) return null;
  if (row.status !== "stored" && row.status !== "verified") return null;
  if (scope.submissionId && scope.submissionId !== row.submission_public_id) return null;
  if (scope.dogId && scope.dogId !== row.dog_public_id) return null;
  return row;
}
