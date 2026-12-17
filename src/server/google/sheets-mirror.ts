import { INVENTORY_TABS, SUBMISSION_TAB, type GoogleConfig } from "@/server/google/config";
import { assertPetLensAccount, requestAccessToken } from "@/server/google/auth";
import { SubmissionNotSaved } from "@/server/google/errors";
import { assertManagedTab, submissionRow, upsertSubmissionRow } from "@/server/google/submit";
import { googleJson } from "@/server/google/http";
import { syncObservedWorkbook } from "@/server/google/workbook-tabs";
import { withSessionLock } from "@/server/db/lock";
import { getPool } from "@/server/db/pool";

const MIRROR_TABS = INVENTORY_TABS;

export async function syncInventoryTabs(config: GoogleConfig, fetchImpl: typeof fetch = fetch) {
  for (const tab of MIRROR_TABS) assertManagedTab(tab);
  const token = await requestAccessToken(config, fetchImpl);
  await assertPetLensAccount(token, fetchImpl);
  await withSessionLock(814202, async () => {
    const sheets = await spreadsheetSheets(token, config.sheetId, fetchImpl);
    const titles = sheets.map((sheet) => sheet.title);
    for (const tab of MIRROR_TABS) {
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
    await getPool().query(
      `UPDATE sheet_sync_state SET status = 'synced', synced_version = desired_version, last_synced_at = now(), last_error = NULL
       WHERE status <> 'synced'`,
    );
  });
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

async function replaceTab(token: string, sheetId: string, tab: string, rows: string[][], fetchImpl: typeof fetch) {
  assertManagedTab(tab);
  const existing = await googleJson<{ values?: string[][] }>(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${tab}!A1:Z`)}`,
    token,
  );
  const current = existing.values ?? [];
  const header = (current[0] ?? []).map((cell) => String(cell));
  const expected = rows[0] ?? [];
  if (header.some((cell) => cell.trim()) && !sameHeader(header, expected)) {
    throw new SubmissionNotSaved(`The sheet tab ${tab} already has a different header. Nothing on that tab was changed.`);
  }
  const expectedIds = new Set(rows.slice(1).map((row) => row[0]));
  const preserved = current.slice(1).flatMap((row) => {
    const id = String(row[0] ?? "").trim();
    if (!id || expectedIds.has(id)) return [];
    return [row.map((cell) => String(cell))];
  });
  const values = [expected, ...rows.slice(1), ...preserved];
  await googleJson(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${tab}!A1`)}?valueInputOption=RAW`,
    token,
    { values },
    "PUT",
  );
  const writtenIds = new Set(values.map((row) => row[0]));
  const leftovers = current.slice(values.length);
  const safeToClear = leftovers.every((row) => {
    const id = String(row[0] ?? "").trim();
    return id === "" || writtenIds.has(id);
  });
  if (safeToClear && leftovers.length > 0) {
    const clearStart = values.length + 1;
    await googleJson(
      fetchImpl,
      `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${tab}!A${clearStart}:Z${current.length}`)}:clear`,
      token,
      {},
    );
  }
}

function sameHeader(current: string[], expected: string[]) {
  return expected.every((cell, index) => (current[index] ?? "") === cell);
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
  const columns = sheet.title === SUBMISSION_TAB ? 12 : 8;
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
    original_filename: string | null;
    review_status: string;
    provider_object_id: string | null;
    sha256: string | null;
  }>(
    `SELECT v.public_id, s.public_id AS submission_public_id, so.original_filename, v.review_status,
            so.provider_object_id, encode(so.sha256, 'hex') AS sha256
     FROM videos v
     JOIN submissions s ON s.id = v.submission_id
     LEFT JOIN storage_objects so ON so.id = v.storage_object_id
     WHERE v.deleted_at IS NULL
     ORDER BY v.id`,
  );
  return [
    ["Video ID", "Submission ID", "Original filename", "Review", "Drive file id", "Drive link", "SHA-256"],
    ...result.rows.map((row) => [
      row.public_id,
      row.submission_public_id,
      row.original_filename ?? "",
      row.review_status,
      row.provider_object_id ?? "",
      driveLink(row.provider_object_id),
      row.sha256 ?? "",
    ]),
  ];
}

async function documentRows() {
  const result = await getPool().query<{
    public_id: string;
    submission_public_id: string;
    original_filename: string | null;
    provider_object_id: string | null;
    sha256: string | null;
  }>(
    `SELECT d.public_id, s.public_id AS submission_public_id, so.original_filename, so.provider_object_id, encode(so.sha256, 'hex') AS sha256
     FROM documents d
     JOIN submissions s ON s.id = d.submission_id
     LEFT JOIN storage_objects so ON so.id = d.storage_object_id
     WHERE d.deleted_at IS NULL
     ORDER BY d.id`,
  );
  return [
    ["Document ID", "Submission ID", "Original filename", "Drive file id", "Drive link", "SHA-256"],
    ...result.rows.map((row) => [
      row.public_id,
      row.submission_public_id,
      row.original_filename ?? "",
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
     LEFT JOIN dog_entries de ON de.dog_id = dogs.id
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
    videos: string;
    documents: string;
    folder_id: string | null;
  }>(
    `SELECT s.public_id, r.full_name, r.email::text AS email, o.name AS organization, s.field_of_research, s.research_details, s.notes,
            s.created_at, s.intake_status,
            (SELECT COUNT(*) FROM videos v WHERE v.submission_id = s.id AND v.deleted_at IS NULL)::text AS videos,
            (SELECT COUNT(*) FROM documents d WHERE d.submission_id = s.id AND d.deleted_at IS NULL)::text AS documents,
            (SELECT provider_container_id FROM storage_containers c WHERE c.submission_id = s.id AND c.kind = 'root') AS folder_id
     FROM submissions s
     JOIN researchers r ON r.id = s.researcher_id
     JOIN organizations o ON o.id = s.organization_id
     ORDER BY s.id`,
  );
  for (const row of result.rows) {
    await upsertSubmissionRow(
      token,
      sheetId,
      submissionRow({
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
        status: row.intake_status === "finalized" ? "Received" : "Partial",
      }),
      fetchImpl,
    );
  }
}

async function dogRows() {
  const result = await getPool().query<{ dog_public_id: string; submission_public_id: string; researcher_label: string | null; claimed: string | null }>(
    `SELECT dogs.public_id AS dog_public_id, s.public_id AS submission_public_id, de.researcher_label, de.claimed_dog_public_id AS claimed
     FROM dog_entries de
     JOIN dogs ON dogs.id = de.dog_id
     JOIN submissions s ON s.id = de.submission_id
     ORDER BY de.id`,
  );
  return [
    ["Dog ID", "Submission ID", "Label", "Claimed Dog ID"],
    ...result.rows.map((row) => [row.dog_public_id, row.submission_public_id, row.researcher_label ?? "", row.claimed ?? ""]),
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
