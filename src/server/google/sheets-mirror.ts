import { INVENTORY_TABS, SUBMISSION_TAB, type GoogleConfig } from "@/server/google/config";
import { requestAccessToken } from "@/server/google/auth";
import { assertManagedTab, submissionRow, upsertSubmissionRow } from "@/server/google/submit";
import { googleJson } from "@/server/google/http";
import { getPool } from "@/server/db/pool";

const MIRROR_TABS = INVENTORY_TABS;

export async function syncInventoryTabs(config: GoogleConfig, fetchImpl: typeof fetch = fetch) {
  for (const tab of MIRROR_TABS) assertManagedTab(tab);
  const token = await requestAccessToken(config, fetchImpl);
  await getPool().query("SELECT pg_advisory_lock(814202)");
  try {
    const titles = await sheetTitles(token, config.sheetId, fetchImpl);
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
    await getPool().query(
      `UPDATE sheet_sync_state SET status = 'synced', synced_version = desired_version, last_synced_at = now(), last_error = NULL
       WHERE status <> 'synced'`,
    );
  } finally {
    await getPool().query("SELECT pg_advisory_unlock(814202)");
  }
}

async function sheetTitles(token: string, sheetId: string, fetchImpl: typeof fetch) {
  const spreadsheet = await googleJson<{ sheets?: { properties?: { title?: string } }[] }>(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties.title`,
    token,
  );
  return (spreadsheet.sheets ?? []).map((sheet) => sheet.properties?.title ?? "");
}

async function replaceTab(token: string, sheetId: string, tab: string, rows: string[][], fetchImpl: typeof fetch) {
  assertManagedTab(tab);
  const values = rows.length > 0 ? rows : [[""]];
  await googleJson(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${tab}!A1`)}?valueInputOption=RAW`,
    token,
    { values },
    "PUT",
  );
  const clearStart = values.length + 1;
  await googleJson(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`${tab}!A${clearStart}:Z${clearStart + 500}`)}:clear`,
    token,
    {},
  );
}

async function videoRows() {
  const result = await getPool().query<{
    public_id: string;
    submission_public_id: string;
    original_filename: string | null;
    review_status: string;
    provider_object_id: string | null;
  }>(
    `SELECT v.public_id, s.public_id AS submission_public_id, so.original_filename, v.review_status, so.provider_object_id
     FROM videos v
     JOIN submissions s ON s.id = v.submission_id
     LEFT JOIN storage_objects so ON so.id = v.storage_object_id
     WHERE v.deleted_at IS NULL
     ORDER BY v.id`,
  );
  return [
    ["Video ID", "Submission ID", "Original filename", "Review", "Drive file id"],
    ...result.rows.map((row) => [row.public_id, row.submission_public_id, row.original_filename ?? "", row.review_status, row.provider_object_id ?? ""]),
  ];
}

async function documentRows() {
  const result = await getPool().query<{ public_id: string; submission_public_id: string; original_filename: string | null }>(
    `SELECT d.public_id, s.public_id AS submission_public_id, so.original_filename
     FROM documents d
     JOIN submissions s ON s.id = d.submission_id
     LEFT JOIN storage_objects so ON so.id = d.storage_object_id
     WHERE d.deleted_at IS NULL
     ORDER BY d.id`,
  );
  return [["Document ID", "Submission ID", "Original filename"], ...result.rows.map((row) => [row.public_id, row.submission_public_id, row.original_filename ?? ""])];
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
  const result = await getPool().query<{ id: string; submission_public_id: string; status: string; original_filename: string | null }>(
    `SELECT a.id::text, s.public_id AS submission_public_id, a.status, so.original_filename
     FROM archives a
     JOIN submissions s ON s.id = a.submission_id
     LEFT JOIN storage_objects so ON so.id = a.storage_object_id
     ORDER BY a.id`,
  );
  return [["Archive row", "Submission ID", "Status", "Original filename"], ...result.rows.map((row) => [row.id, row.submission_public_id, row.status, row.original_filename ?? ""])];
}
