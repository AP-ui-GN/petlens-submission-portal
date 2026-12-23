import type { GoogleConfig } from "@/server/google/config";
import { SubmissionNotSaved } from "@/server/google/errors";
import { googleJson } from "@/server/google/http";
import { getPool } from "@/server/db/pool";
import { portalOwnedKeys } from "@/server/google/sheet-ownership";
import { ensureSheetRows } from "@/server/google/sheet-grid";

/** Headers read from Data - PETLENS FORM on 16 Dec 2026. A different header is refused. */
export const OBSERVED_WORKBOOK_HEADERS = {
  "OWNER DATA": ["Owner ID", "Full Name", "Email", "Submission Date"],
  "DOG DATA": [
    "Dog ID",
    "Owner ID",
    "Dog Name",
    "Breed",
    "Age",
    "Weight",
    "Reported Health Concerns",
    "Previous Injuries or Surgeries",
    "Video ID",
    "Video Link",
  ],
  CONSENT: [
    "Submission ID",
    "Owner ID",
    "Dog ID",
    "Video ID",
    "Submission Authorization",
    "Research Permission",
    "AI Development Permission",
    "AI Training Permission",
    "Testing Permission",
    "Publication Permission",
    "Consent Date",
  ],
} as const;

/** This tab was not in the workbook. The portal creates it only with this header. */
export const BATCH_SUBMISSIONS_HEADER = [
  "Submission ID",
  "Organization",
  "Total files",
  "Successful uploads",
  "Failed uploads",
  "Pending uploads",
  "Batch completion status",
] as const;

/** RESPONSES is the original form export. It has no portal submission id and is never written. */
export const FORM_EXPORT_TAB = "RESPONSES";

type TabName = keyof typeof OBSERVED_WORKBOOK_HEADERS | "BATCH SUBMISSIONS";

export async function syncObservedWorkbook(config: GoogleConfig, token: string, fetchImpl: typeof fetch) {
  const sheets = await sheetTitles(config.sheetId, token, fetchImpl);
  for (const tab of Object.keys(OBSERVED_WORKBOOK_HEADERS) as Array<keyof typeof OBSERVED_WORKBOOK_HEADERS>) {
    if (!sheets.includes(tab)) continue;
    await writePreserving(config.sheetId, token, tab, [...OBSERVED_WORKBOOK_HEADERS[tab]], await rowsFor(tab), fetchImpl);
  }
  if (!sheets.includes("BATCH SUBMISSIONS")) {
    await googleJson(fetchImpl, `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}:batchUpdate`, token, {
      requests: [{ addSheet: { properties: { title: "BATCH SUBMISSIONS" } } }],
    });
  }
  await writePreserving(config.sheetId, token, "BATCH SUBMISSIONS", [...BATCH_SUBMISSIONS_HEADER], await batchRows(), fetchImpl);
}

async function sheetTitles(sheetId: string, token: string, fetchImpl: typeof fetch) {
  const spreadsheet = await googleJson<{ sheets?: { properties?: { title?: string } }[] }>(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties.title`,
    token,
  );
  return (spreadsheet.sheets ?? []).map((sheet) => sheet.properties?.title ?? "");
}

async function writePreserving(sheetId: string, token: string, tab: TabName, expected: string[], rows: string[][], fetchImpl: typeof fetch) {
  const existing = await googleJson<{ values?: string[][] }>(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${tab}!A1:AZ`)}`,
    token,
  );
  const current = existing.values ?? [];
  const header = (current[0] ?? []).map((cell) => String(cell));
  if (header.some((cell) => cell.trim()) && !sameHeader(header, expected)) {
    throw new SubmissionNotSaved(`The sheet tab ${tab} already has a different header. Nothing on that tab was changed.`);
  }
  const ids = new Set(rows.map((row) => observedKey(tab, row)));
  const owned = await portalOwnedKeys(tab);
  const preserved = current.slice(1).flatMap((row) => {
    const cells = row.map((cell) => String(cell));
    const id = String(cells[0] ?? "").trim();
    const key = observedKey(tab, cells);
    if (!id || ids.has(key) || owned.has(key)) return [];
    return [cells];
  });
  const values = [expected, ...rows, ...preserved];
  if (sameValues(current, values)) return;
  await ensureSheetRows(token, sheetId, tab, values.length, fetchImpl, values[0]?.length ?? 0);
  for (let start = 0; start < values.length; start += 500) {
    const chunk = values.slice(start, start + 500);
    await googleJson(
      fetchImpl,
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${tab}!A${start + 1}`)}?valueInputOption=RAW`,
      token,
      { values: chunk },
      "PUT",
    );
  }
  const writtenKeys = new Set(values.map((row) => observedKey(tab, row)));
  const leftovers = current.slice(values.length);
  const safeToClear = leftovers.every((row) => {
    const cells = row.map((cell) => String(cell));
    const id = String(cells[0] ?? "").trim();
    const key = observedKey(tab, cells);
    return id === "" || owned.has(key) || writtenKeys.has(key);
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

function observedKey(tab: string, row: string[]) {
  if (tab === "DOG DATA") return `${row[0] ?? ""}|${row[1] ?? ""}`;
  return String(row[0] ?? "");
}

function sameHeader(current: string[], expected: string[]) {
  return current.length === expected.length && expected.every((cell, index) => current[index] === cell);
}

function sameValues(current: string[][], expected: string[][]) {
  if (current.length !== expected.length) return false;
  return expected.every((row, rowIndex) => {
    const existing = (current[rowIndex] ?? []).map((cell) => String(cell));
    return row.length === existing.length && row.every((cell, index) => existing[index] === cell);
  });
}

async function rowsFor(tab: keyof typeof OBSERVED_WORKBOOK_HEADERS) {
  if (tab === "OWNER DATA") return ownerRows();
  if (tab === "DOG DATA") return dogRows();
  return consentRows();
}

async function ownerRows() {
  const rows = await getPool().query<{ public_id: string; full_name: string; email: string; created_at: Date }>(
    `SELECT s.public_id, COALESCE(consent.accepted_name, r.full_name) AS full_name, r.email, s.created_at
     FROM submissions s
     JOIN researchers r ON r.id = s.researcher_id
     LEFT JOIN consent_records consent ON consent.submission_id = s.id
     WHERE s.intake_status = 'finalized'
     ORDER BY s.id`,
  );
  return rows.rows.map((row) => [row.public_id, row.full_name, row.email, row.created_at.toISOString()]);
}

async function dogRows() {
  const rows = await getPool().query<{
    dog_id: string;
    owner_id: string;
    label: string | null;
    breed: string | null;
    age_months: number | null;
    weight_kg: string | null;
    video_id: string | null;
    video_link: string | null;
  }>(
    `SELECT dogs.public_id AS dog_id, s.public_id AS owner_id, entries.researcher_label AS label,
            entries.breed_reported AS breed, entries.age_months, entries.weight_kg::text,
            (SELECT string_agg(v.public_id, ', ' ORDER BY v.id) FROM videos v
              JOIN storage_objects stored ON stored.id = v.storage_object_id
              WHERE v.dog_entry_id = entries.id AND v.deleted_at IS NULL AND stored.status IN ('stored', 'verified')) AS video_id,
            (SELECT string_agg('https://drive.google.com/file/d/' || so.provider_object_id || '/view', ', ' ORDER BY v.id)
               FROM videos v
               JOIN storage_objects so ON so.id = v.storage_object_id
              WHERE v.dog_entry_id = entries.id AND v.deleted_at IS NULL AND so.provider_object_id IS NOT NULL) AS video_link
     FROM dog_entries entries
     JOIN dogs ON dogs.id = entries.dog_id
     JOIN submissions s ON s.id = entries.submission_id
     WHERE s.intake_status = 'finalized'
     ORDER BY entries.id`,
  );
  return rows.rows.map((row) => [
    row.dog_id,
    row.owner_id,
    row.label ?? "",
    row.breed ?? "",
    row.age_months == null ? "" : String(row.age_months),
    row.weight_kg ?? "",
    "",
    "",
    row.video_id ?? "",
    row.video_link ?? "",
  ]);
}

/** Each permission column is its own stored answer. One status is never copied across the five. */
async function consentRows() {
  const rows = await getPool().query<{
    public_id: string;
    accepted_at: Date;
    dog_ids: string | null;
    video_ids: string | null;
    version_label: string;
    research: string;
    ai_development: string;
    ai_training: string;
    testing: string;
    publication: string;
  }>(
    `SELECT s.public_id, records.accepted_at, versions.version_label,
            (SELECT string_agg(dogs.public_id, ', ' ORDER BY entries.id) FROM dog_entries entries JOIN dogs ON dogs.id = entries.dog_id WHERE entries.submission_id = s.id) AS dog_ids,
            (SELECT string_agg(v.public_id, ', ' ORDER BY v.id) FROM videos v
              JOIN storage_objects stored ON stored.id = v.storage_object_id
              WHERE v.submission_id = s.id AND v.deleted_at IS NULL AND stored.status IN ('stored', 'verified')) AS video_ids,
            COALESCE((SELECT CASE WHEN a.status = 'provided' THEN a.permission_code ELSE a.status END FROM submission_permission_answers a WHERE a.submission_id = s.id AND a.permission_key = 'research'), 'not_provided') AS research,
            COALESCE((SELECT CASE WHEN a.status = 'provided' THEN a.permission_code ELSE a.status END FROM submission_permission_answers a WHERE a.submission_id = s.id AND a.permission_key = 'ai_development'), 'not_provided') AS ai_development,
            COALESCE((SELECT CASE WHEN a.status = 'provided' THEN a.permission_code ELSE a.status END FROM submission_permission_answers a WHERE a.submission_id = s.id AND a.permission_key = 'ai_training'), 'not_provided') AS ai_training,
            COALESCE((SELECT CASE WHEN a.status = 'provided' THEN a.permission_code ELSE a.status END FROM submission_permission_answers a WHERE a.submission_id = s.id AND a.permission_key = 'testing'), 'not_provided') AS testing,
            COALESCE((SELECT CASE WHEN a.status = 'provided' THEN a.permission_code ELSE a.status END FROM submission_permission_answers a WHERE a.submission_id = s.id AND a.permission_key = 'publication'), 'not_provided') AS publication
     FROM submissions s
     JOIN consent_records records ON records.submission_id = s.id
     JOIN consent_versions versions ON versions.id = records.consent_version_id
     WHERE s.intake_status = 'finalized'
     ORDER BY s.id`,
  );
  return rows.rows.map((row) => [
    row.public_id,
    row.public_id,
    row.dog_ids ?? "",
    row.video_ids ?? "",
    row.version_label,
    row.research,
    row.ai_development,
    row.ai_training,
    row.testing,
    row.publication,
    row.accepted_at.toISOString(),
  ]);
}

async function batchRows() {
  const rows = await getPool().query<{
    public_id: string;
    organization: string;
    total: string;
    stored: string;
    failed: string;
    pending: string;
    intake_status: string;
  }>(
    `SELECT s.public_id, o.name AS organization, s.intake_status,
            COUNT(u.id)::text AS total,
            COUNT(u.id) FILTER (WHERE u.status = 'completed')::text AS stored,
            COUNT(u.id) FILTER (WHERE u.status = 'failed')::text AS failed,
            COUNT(u.id) FILTER (WHERE u.status IN ('reserved', 'uploading'))::text AS pending
     FROM submissions s
     JOIN organizations o ON o.id = s.organization_id
     LEFT JOIN upload_sessions u ON u.submission_id = s.id
     WHERE s.intake_status = 'finalized'
     GROUP BY s.id, o.name
     ORDER BY s.id`,
  );
  return rows.rows.map((row) => [row.public_id, row.organization, row.total, row.stored, row.failed, row.pending, row.intake_status]);
}
