import { INVENTORY_TABS, SHEET_COLUMNS, SUBMISSION_TAB, type GoogleConfig } from "@/server/google/config";
import { assertPetLensAccount, requestAccessToken } from "@/server/google/auth";
import { SubmissionNotSaved } from "@/server/google/errors";
import { assertManagedTab, submissionRow } from "@/server/google/submit";
import { googleJson } from "@/server/google/http";
import { portalOwnedKeys } from "@/server/google/sheet-ownership";
import { syncObservedWorkbook } from "@/server/google/workbook-tabs";
import { withSessionLock } from "@/server/db/lock";
import { getPool } from "@/server/db/pool";
import { ensureSheetRows } from "@/server/google/sheet-grid";

const MIRROR_TABS = INVENTORY_TABS;

export async function syncInventoryTabs(config: GoogleConfig, fetchImpl: typeof fetch = fetch, submissionPublicId?: string) {
  for (const tab of MIRROR_TABS) assertManagedTab(tab);
  const token = await requestAccessToken(config, fetchImpl);
  await assertPetLensAccount(token, fetchImpl);
  const { assertDisposableGoogleReady } = await import("@/server/google/disposable-preflight");
  await assertDisposableGoogleReady(fetchImpl);
  await withSessionLock(814202, async () => {
    const snapshot = await getPool().query<{ entity_type: string; entity_id: string; tab: string; desired_version: string }>(
      `SELECT entity_type, entity_id::text, tab, desired_version::text FROM sheet_sync_state WHERE status <> 'synced'`,
    );
    await recordAttempt("started", "Full mirror started", submissionPublicId);
    try {
      await writeMirror(token, config, fetchImpl);
      await markSnapshotSynced(snapshot);
      await recordAttempt("succeeded", "Full mirror completed", submissionPublicId);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Sheets sync failed";
      for (const row of snapshot.rows) {
        await getPool().query(
          `UPDATE sheet_sync_state
           SET status = 'failed', attempts = attempts + 1, last_error = $5, next_attempt_at = now()
           WHERE entity_type = $1 AND entity_id = $2 AND tab = $3 AND desired_version = $4`,
          [row.entity_type, row.entity_id, row.tab, row.desired_version, detail],
        );
      }
      await recordAttempt("failed", detail, submissionPublicId);
      throw error;
    }
  });
}

async function writeMirror(token: string, config: GoogleConfig, fetchImpl: typeof fetch) {
    const sheets = await spreadsheetSheets(token, config.sheetId, fetchImpl);
    const titles = sheets.map((sheet) => sheet.title);
    for (const tab of [SUBMISSION_TAB, ...MIRROR_TABS]) {
      if (!titles.includes(tab)) {
        await googleJson(fetchImpl, `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}:batchUpdate`, token, {
          requests: [{ addSheet: { properties: { title: tab } } }],
        });
      }
    }
    await replaceTab(token, config.sheetId, "VIDEO INVENTORY", await videoRows(), fetchImpl);
    await replaceTab(token, config.sheetId, "DOCUMENT INVENTORY", await documentRows(), fetchImpl);
    await replaceTab(token, config.sheetId, "DOG INVENTORY", await dogInventoryRows(), fetchImpl);
    await replaceTab(token, config.sheetId, "DOG ENTRIES", await dogRows(), fetchImpl);
    await replaceTab(token, config.sheetId, "ARCHIVE INVENTORY", await archiveRows(), fetchImpl);
    await syncSubmissionMirror(token, config.sheetId, fetchImpl);
    await syncObservedWorkbook(config, token, fetchImpl);
    await formatReportingTabs(token, config.sheetId, fetchImpl);
}

export function inventoryFilterRange(sheetId: number, columns: number) {
  return { sheetId, startRowIndex: 0, startColumnIndex: 0, endColumnIndex: columns };
}

type SheetMeta = { id?: number; title: string };

async function spreadsheetSheets(token: string, sheetId: string, fetchImpl: typeof fetch) {
  const spreadsheet = await googleJson<{ sheets?: { properties?: { sheetId?: number; title?: string } }[] }>(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties(sheetId,title)`,
    token,
  );
  return (spreadsheet.sheets ?? []).map((sheet) => ({ id: sheet.properties?.sheetId, title: sheet.properties?.title ?? "" }));
}

const SHEET_WRITE_CHUNK = 500;

const PREVIOUS_VIDEO_HEADER = [
  "Video ID", "Submission ID", "Dog ID", "Original filename", "File size", "Review",
  "Recording date", "Recording date status", "Surface", "Surface status", "Camera angle", "Camera angle status",
  "Gait", "Gait status", "Slow motion", "Slow motion status", "Duration ms", "Width", "Height", "FPS",
  "Drive file id", "Drive link", "SHA-256",
];
const PREVIOUS_DOG_ENTRY_HEADER = ["Dog ID", "Submission ID", "Label", "Claimed Dog ID", "Breed", "Breed status", "Age months", "Age status", "Weight kg", "Weight status", "Video IDs"];

const LEGACY_HEADERS: Record<string, string[][]> = {
  "VIDEO INVENTORY": [
    ["Video ID", "Submission ID", "Original filename", "Review", "Drive file id", "Drive link", "SHA-256"],
    PREVIOUS_VIDEO_HEADER,
  ],
  "DOCUMENT INVENTORY": [["Document ID", "Submission ID", "Original filename", "Drive file id", "Drive link", "SHA-256"]],
  SUBMISSIONS: [["ID", "name", "email", "organization", "field", "details", "date", "video count", "document count", "Drive references", "status", "notes"]],
  "DOG ENTRIES": [
    ["Dog ID", "Submission ID", "Label", "Claimed Dog ID"],
    PREVIOUS_DOG_ENTRY_HEADER,
  ],
};

async function replaceTab(token: string, sheetId: string, tab: string, rows: string[][], fetchImpl: typeof fetch) {
  assertManagedTab(tab);
  const existing = await googleJson<{ values?: string[][] }>(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${tab}!A1:AZ`)}`,
    token,
  );
  const current = existing.values ?? [];
  const header = (current[0] ?? []).map((cell) => String(cell));
  const expected = rows[0] ?? [];
  const legacy = LEGACY_HEADERS[tab] ?? [];
  const upgrading = legacy.some((candidate) => sameHeader(header, candidate));
  if (header.some((cell) => cell.trim()) && !sameHeader(header, expected) && !upgrading) {
    throw new SubmissionNotSaved(`The sheet tab ${tab} already has a different header. Nothing on that tab was changed.`);
  }
  const expectedIds = new Set(rows.slice(1).map((row) => rowKey(tab, row)));
  const owned = await portalOwnedKeys(tab);
  const preserved = current.slice(1).flatMap((row) => {
    const id = String(row[0] ?? "").trim();
    const key = rowKey(tab, row.map((cell) => String(cell)));
    if (!id || expectedIds.has(key) || owned.has(key)) return [];
    return [row.map((cell) => String(cell))];
  });
  const values = [expected, ...rows.slice(1), ...preserved];
  if (!upgrading && sameValues(current, values)) return;
  await writeValues(token, sheetId, tab, values, fetchImpl);
  const writtenKeys = new Set(values.map((row) => rowKey(tab, row)));
  const leftovers = current.slice(values.length);
  const safeToClear = leftovers.every((row) => {
    const cells = row.map((cell) => String(cell));
    const id = String(cells[0] ?? "").trim();
    return id === "" || owned.has(rowKey(tab, cells)) || writtenKeys.has(rowKey(tab, cells));
  });
  if (safeToClear && leftovers.length > 0) {
    const clearStart = values.length + 1;
    await googleJson(
      fetchImpl,
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${tab}!A${clearStart}:AZ${current.length}`)}:clear`,
      token,
      {},
    );
  }
}

async function writeValues(token: string, sheetId: string, tab: string, values: string[][], fetchImpl: typeof fetch) {
  await ensureSheetRows(token, sheetId, tab, values.length, fetchImpl, values[0]?.length ?? 0);
  for (let start = 0; start < values.length; start += SHEET_WRITE_CHUNK) {
    const chunk = values.slice(start, start + SHEET_WRITE_CHUNK);
    const row = start + 1;
    await googleJson(
      fetchImpl,
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${tab}!A${row}`)}?valueInputOption=RAW`,
      token,
      { values: chunk },
      "PUT",
    );
  }
}

function sameHeader(current: string[], expected: string[]) {
  return current.length === expected.length && expected.every((cell, index) => current[index] === cell);
}

function sameValues(current: string[][], expected: string[][]) {
  if (current.length !== expected.length) return false;
  return expected.every((row, rowIndex) => {
    const existing = current[rowIndex] ?? [];
    return row.length === existing.length && row.every((cell, index) => String(existing[index] ?? "") === cell);
  });
}

function rowKey(tab: string, row: string[]) {
  if (tab === "DOG ENTRIES" || tab === "DOG DATA") return `${row[0] ?? ""}|${row[1] ?? ""}`;
  return String(row[0] ?? "");
}

async function recordAttempt(status: "started" | "succeeded" | "failed", detail: string, submissionPublicId?: string) {
  await getPool().query(
    `INSERT INTO sheet_sync_attempts (submission_id, status, detail)
     VALUES ((SELECT id FROM submissions WHERE public_id = $1), $2, $3)`,
    [submissionPublicId ?? null, status, detail],
  );
}

async function markSnapshotSynced(snapshot: { rows: { entity_type: string; entity_id: string; tab: string; desired_version: string }[] }) {
  for (const row of snapshot.rows) {
    await getPool().query(
      `UPDATE sheet_sync_state
       SET status = 'synced', synced_version = desired_version, last_synced_at = now(), last_error = NULL
       WHERE entity_type = $1 AND entity_id = $2 AND tab = $3 AND desired_version = $4
         AND (
           ($1 = 'submission' AND EXISTS (
             SELECT 1 FROM submissions WHERE id = $2::bigint AND intake_status = 'finalized'
           ))
           OR ($1 = 'video' AND EXISTS (
             SELECT 1 FROM videos v
             JOIN submissions s ON s.id = v.submission_id
             WHERE v.id = $2::bigint AND s.intake_status = 'finalized'
           ))
         )`,
      [row.entity_type, row.entity_id, row.tab, row.desired_version],
    );
  }
}

async function formatReportingTabs(token: string, sheetId: string, fetchImpl: typeof fetch) {
  const sheets = await spreadsheetSheets(token, sheetId, fetchImpl);
  const managed = new Set<string>([SUBMISSION_TAB, ...MIRROR_TABS]);
  const requests = sheets.flatMap((sheet) => formatRequests(sheet, managed.has(sheet.title)));
  if (requests.length === 0) return;
  await googleJson(fetchImpl, `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}:batchUpdate`, token, { requests });
}

function formatRequests(sheet: SheetMeta, managed: boolean) {
  if (!managed || sheet.id == null) return [];
  const columns = sheet.title === SUBMISSION_TAB ? 13 : sheet.title === "VIDEO INVENTORY" ? 37 : sheet.title === "DOCUMENT INVENTORY" ? 9 : sheet.title === "DOG ENTRIES" ? 12 : 8;
  return [
    {
      updateSheetProperties: {
        properties: { sheetId: sheet.id, gridProperties: { frozenRowCount: 1 } },
        fields: "gridProperties.frozenRowCount",
      },
    },
    {
      setBasicFilter: {
        filter: { range: inventoryFilterRange(sheet.id, columns) },
      },
    },
    {
      updateDimensionProperties: {
        range: { sheetId: sheet.id, dimension: "COLUMNS", startIndex: 0, endIndex: columns },
        properties: { pixelSize: 180 },
        fields: "pixelSize",
      },
    },
  ];
}

async function videoRows() {
  const result = await getPool().query<{
    public_id: string;
    submission_public_id: string;
    dog_public_id: string | null;
    original_filename: string | null;
    size_bytes: string | null;
    review_status: string;
    recorded_on: Date | string | null;
    recorded_on_status: string;
    surface_code: string | null;
    surface_status: string;
    camera_angle_code: string | null;
    camera_angle_status: string;
    gait_type_code: string | null;
    gait_type_status: string;
    is_slow_motion: boolean | null;
    is_slow_motion_status: string;
    movement_direction_code: string | null;
    movement_direction_status: string;
    visible_limbs: string | null;
    visible_limbs_status: string;
    whole_dog_visible: boolean | null;
    whole_dog_visible_status: string;
    camera_position_code: string | null;
    camera_position_status: string;
    video_quality_code: string | null;
    video_quality_status: string;
    lighting_code: string | null;
    lighting_status: string;
    recording_device: string | null;
    recording_device_status: string;
    duration_ms: number | null;
    width: number | null;
    height: number | null;
    fps_average: string | null;
    provider_object_id: string | null;
    sha256: string | null;
  }>(
    `SELECT v.public_id, s.public_id AS submission_public_id, dogs.public_id AS dog_public_id,
            so.original_filename, so.size_bytes::text, v.review_status,
            v.recorded_on, v.recorded_on_status, v.surface_code, v.surface_status,
            v.camera_angle_code, v.camera_angle_status, v.gait_type_code, v.gait_type_status,
            v.is_slow_motion, v.is_slow_motion_status,
            v.movement_direction_code, v.movement_direction_status, v.visible_limbs, v.visible_limbs_status,
            v.whole_dog_visible, v.whole_dog_visible_status, v.camera_position_code, v.camera_position_status,
            v.video_quality_code, v.video_quality_status, v.lighting_code, v.lighting_status,
            v.recording_device, v.recording_device_status,
            tech.duration_ms, tech.width, tech.height, tech.fps_average::text,
            so.provider_object_id, encode(so.sha256, 'hex') AS sha256
     FROM videos v
     JOIN submissions s ON s.id = v.submission_id
     LEFT JOIN dog_entries de ON de.id = v.dog_entry_id
     LEFT JOIN dogs ON dogs.id = de.dog_id
     LEFT JOIN storage_objects so ON so.id = v.storage_object_id
     LEFT JOIN video_technical_metadata tech ON tech.video_id = v.id
     WHERE v.deleted_at IS NULL AND s.intake_status = 'finalized'
       AND so.status IN ('stored', 'verified')
     ORDER BY v.id`,
  );
  return [
    [
      "Video ID", "Submission ID", "Dog ID", "Original filename", "File size", "Review",
      "Recording date", "Recording date status", "Surface", "Surface status", "Camera angle", "Camera angle status",
      "Gait", "Gait status", "Slow motion", "Slow motion status", "Duration ms", "Width", "Height", "FPS",
      "Drive file id", "Drive link", "SHA-256",
      "Movement direction", "Movement direction status", "Visible limbs", "Visible limbs status",
      "Whole dog visible", "Whole dog visible status", "Camera position", "Camera position status",
      "Video quality", "Video quality status", "Lighting", "Lighting status",
      "Recording device", "Recording device status",
    ],
    ...result.rows.map((row) => [
      row.public_id,
      row.submission_public_id,
      row.dog_public_id ?? "",
      row.original_filename ?? "",
      row.size_bytes ?? "",
      row.review_status,
      row.recorded_on_status === "provided" ? dateText(row.recorded_on) : "",
      row.recorded_on_status,
      row.surface_status === "provided" ? row.surface_code ?? "" : "",
      row.surface_status,
      row.camera_angle_status === "provided" ? row.camera_angle_code ?? "" : "",
      row.camera_angle_status,
      row.gait_type_status === "provided" ? row.gait_type_code ?? "" : "",
      row.gait_type_status,
      row.is_slow_motion_status === "provided" ? String(row.is_slow_motion) : "",
      row.is_slow_motion_status,
      row.duration_ms == null ? "" : String(row.duration_ms),
      row.width == null ? "" : String(row.width),
      row.height == null ? "" : String(row.height),
      row.fps_average ?? "",
      row.provider_object_id ?? "",
      driveLink(row.provider_object_id),
      row.sha256 ?? "",
      row.movement_direction_status === "provided" ? row.movement_direction_code ?? "" : "",
      row.movement_direction_status,
      row.visible_limbs_status === "provided" ? row.visible_limbs ?? "" : "",
      row.visible_limbs_status,
      row.whole_dog_visible_status === "provided" ? String(row.whole_dog_visible) : "",
      row.whole_dog_visible_status,
      row.camera_position_status === "provided" ? row.camera_position_code ?? "" : "",
      row.camera_position_status,
      row.video_quality_status === "provided" ? row.video_quality_code ?? "" : "",
      row.video_quality_status,
      row.lighting_status === "provided" ? row.lighting_code ?? "" : "",
      row.lighting_status,
      row.recording_device_status === "provided" ? row.recording_device ?? "" : "",
      row.recording_device_status,
    ]),
  ];
}

function dateText(value: Date | string | null) {
  if (!value) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

async function documentRows() {
  const result = await getPool().query<{
    public_id: string;
    submission_public_id: string;
    original_filename: string | null;
    category_code: string | null;
    description: string | null;
    size_bytes: string | null;
    provider_object_id: string | null;
    sha256: string | null;
  }>(
    `SELECT d.public_id, s.public_id AS submission_public_id, so.original_filename, d.category_code, d.description,
            so.size_bytes::text, so.provider_object_id, encode(so.sha256, 'hex') AS sha256
     FROM documents d
     JOIN submissions s ON s.id = d.submission_id
     LEFT JOIN storage_objects so ON so.id = d.storage_object_id
     WHERE d.deleted_at IS NULL AND s.intake_status = 'finalized'
       AND so.status IN ('stored', 'verified')
     ORDER BY d.id`,
  );
  return [
    ["Document ID", "Submission ID", "Original filename", "Category", "Description", "File size", "Drive file id", "Drive link", "SHA-256"],
    ...result.rows.map((row) => [
      row.public_id,
      row.submission_public_id,
      row.original_filename ?? "",
      row.category_code ?? "",
      row.description ?? "",
      row.size_bytes ?? "",
      row.provider_object_id ?? "",
      driveLink(row.provider_object_id),
      row.sha256 ?? "",
    ]),
  ];
}

async function dogInventoryRows() {
  const result = await getPool().query<{ public_id: string; status: string; confirmed_breed: string | null; entries: string }>(
    `SELECT dogs.public_id, dogs.status, dogs.confirmed_breed, COUNT(de.id)::text AS entries
     FROM dogs
     JOIN dog_entries de ON de.dog_id = dogs.id
     JOIN submissions s ON s.id = de.submission_id AND s.intake_status = 'finalized'
     GROUP BY dogs.id
     ORDER BY dogs.id`,
  );
  return [
    ["Dog ID", "Status", "Confirmed breed", "Entry count"],
    ...result.rows.map((row) => [row.public_id, row.status, row.confirmed_breed ?? "", row.entries]),
  ];
}

async function syncSubmissionMirror(token: string, sheetId: string, fetchImpl: typeof fetch) {
  assertManagedTab(SUBMISSION_TAB);
  const result = await getPool().query<{
    public_id: string;
    full_name: string;
    email: string;
    organization: string;
    field_of_research: string;
    research_details: string;
    notes: string;
    created_at: Date;
    intake_status: string;
    is_partial: boolean;
    videos: string;
    documents: string;
    folder_id: string | null;
    contributors: string | null;
  }>(
    `SELECT s.public_id, COALESCE(consent.accepted_name, r.full_name) AS full_name, r.email::text AS email, o.name AS organization, s.field_of_research, s.research_details, s.notes,
            s.created_at, s.intake_status, s.is_partial,
            (SELECT string_agg(c.full_name || ' (' || replace(c.role, '_', ' ') || ')', '; ' ORDER BY c.id)
               FROM submission_contributors c WHERE c.submission_id = s.id) AS contributors,
            (SELECT COUNT(*) FROM videos v JOIN storage_objects so ON so.id = v.storage_object_id
              WHERE v.submission_id = s.id AND v.deleted_at IS NULL AND so.status IN ('stored', 'verified'))::text AS videos,
            (SELECT COUNT(*) FROM documents d JOIN storage_objects so ON so.id = d.storage_object_id
              WHERE d.submission_id = s.id AND d.deleted_at IS NULL AND so.status IN ('stored', 'verified'))::text AS documents,
            (SELECT provider_container_id FROM storage_containers c WHERE c.submission_id = s.id AND c.kind = 'root') AS folder_id
     FROM submissions s
     JOIN researchers r ON r.id = s.researcher_id
     JOIN organizations o ON o.id = s.organization_id
     LEFT JOIN consent_records consent ON consent.submission_id = s.id
     WHERE s.intake_status = 'finalized'
     ORDER BY s.id`,
  );
  await replaceTab(
    token,
    sheetId,
    SUBMISSION_TAB,
    [
      [...SHEET_COLUMNS],
      ...result.rows.map((row) => submissionRow({
        submissionId: row.public_id,
        record: {
          fullName: row.full_name,
          email: row.email,
          organizationName: row.organization,
          fieldOfResearch: row.field_of_research,
          researchDetails: row.research_details,
          notes: row.notes,
        },
        videoCount: Number(row.videos),
        documentCount: Number(row.documents),
        folderId: row.folder_id ?? "",
        fileIds: [],
        date: new Date(row.created_at).toISOString(),
        status: row.is_partial ? "Partial" : "Received",
      }).concat(row.contributors ?? "")),
    ],
    fetchImpl,
  );
}

async function dogRows() {
  const result = await getPool().query<{
    dog_public_id: string;
    submission_public_id: string;
    researcher_label: string | null;
    claimed: string | null;
    breed_reported: string | null;
    breed_reported_status: string;
    age_months: number | null;
    age_months_status: string;
    weight_kg: string | null;
    weight_kg_status: string;
    video_ids: string | null;
    notes: string | null;
  }>(
    `SELECT dogs.public_id AS dog_public_id, s.public_id AS submission_public_id, de.researcher_label, de.claimed_dog_public_id AS claimed,
            de.breed_reported, de.breed_reported_status, de.age_months, de.age_months_status, de.weight_kg::text, de.weight_kg_status,
            (SELECT string_agg(v.public_id, ', ' ORDER BY v.id) FROM videos v
              JOIN storage_objects so ON so.id = v.storage_object_id
              WHERE v.dog_entry_id = de.id AND v.deleted_at IS NULL AND so.status IN ('stored', 'verified')) AS video_ids,
            de.notes
     FROM dog_entries de
     JOIN dogs ON dogs.id = de.dog_id
     JOIN submissions s ON s.id = de.submission_id
     WHERE s.intake_status = 'finalized'
     ORDER BY de.id`,
  );
  return [
    ["Dog ID", "Submission ID", "Label", "Claimed Dog ID", "Breed", "Breed status", "Age months", "Age status", "Weight kg", "Weight status", "Video IDs", "Notes"],
    ...result.rows.map((row) => [
      row.dog_public_id,
      row.submission_public_id,
      row.researcher_label ?? "",
      row.claimed ?? "",
      row.breed_reported_status === "provided" ? row.breed_reported ?? "" : "",
      row.breed_reported_status,
      row.age_months_status === "provided" && row.age_months != null ? String(row.age_months) : "",
      row.age_months_status,
      row.weight_kg_status === "provided" ? row.weight_kg ?? "" : "",
      row.weight_kg_status,
      row.video_ids ?? "",
      row.notes ?? "",
    ]),
  ];
}

async function archiveRows() {
  const result = await getPool().query<{
    id: string;
    submission_public_id: string;
    status: string;
    original_filename: string | null;
    provider_object_id: string | null;
    sha256: string | null;
  }>(
    `SELECT a.id::text, s.public_id AS submission_public_id, a.status, so.original_filename,
            so.provider_object_id, encode(so.sha256, 'hex') AS sha256
     FROM archives a
     JOIN submissions s ON s.id = a.submission_id
     LEFT JOIN storage_objects so ON so.id = a.storage_object_id
     WHERE s.intake_status = 'finalized'
     ORDER BY a.id`,
  );
  return [
    ["Archive row", "Submission ID", "Status", "Original filename", "Drive file id", "Drive link", "SHA-256"],
    ...result.rows.map((row) => [
      row.id,
      row.submission_public_id,
      row.status,
      row.original_filename ?? "",
      row.provider_object_id ?? "",
      driveLink(row.provider_object_id),
      row.sha256 ?? "",
    ]),
  ];
}

function driveLink(fileId: string | null) {
  if (!fileId) return "";
  return `https://drive.google.com/file/d/${fileId}/view`;
}
