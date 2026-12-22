import { googleJson } from "@/server/google/http";

/** Google creates a new tab with 1000 rows. A write past that grid is rejected. */
export async function ensureSheetRows(
  token: string,
  spreadsheetId: string,
  tab: string,
  neededRows: number,
  fetchImpl: typeof fetch,
) {
  if (neededRows <= 0) return;
  const spreadsheet = await googleJson<{
    sheets?: { properties?: { sheetId?: number; title?: string; gridProperties?: { rowCount?: number } } }[];
  }>(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties(sheetId,title,gridProperties.rowCount)`,
    token,
  );
  const sheet = (spreadsheet.sheets ?? []).find((item) => item.properties?.title === tab);
  const sheetId = sheet?.properties?.sheetId;
  const rowCount = sheet?.properties?.gridProperties?.rowCount;
  if (sheetId == null || rowCount == null || neededRows <= rowCount) return;
  await googleJson(fetchImpl, `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, token, {
    requests: [{ appendDimension: { sheetId, dimension: "ROWS", length: neededRows - rowCount } }],
  });
}
