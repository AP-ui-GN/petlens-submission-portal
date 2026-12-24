import { googleJson } from "@/server/google/http";

/** Google creates a new tab with 1000 rows and 26 columns. A write past that grid is rejected. */
export async function ensureSheetRows(
  token: string,
  spreadsheetId: string,
  tab: string,
  neededRows: number,
  fetchImpl: typeof fetch,
  neededColumns = 0,
) {
  if (neededRows <= 0 && neededColumns <= 0) return;
  const spreadsheet = await googleJson<{
    sheets?: { properties?: { sheetId?: number; title?: string; gridProperties?: { rowCount?: number; columnCount?: number } } }[];
  }>(
    fetchImpl,
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties(sheetId,title,gridProperties.rowCount,gridProperties.columnCount)`,
    token,
  );
  const sheet = (spreadsheet.sheets ?? []).find((item) => item.properties?.title === tab);
  const sheetId = sheet?.properties?.sheetId;
  const rowCount = sheet?.properties?.gridProperties?.rowCount;
  const columnCount = sheet?.properties?.gridProperties?.columnCount;
  if (sheetId == null) return;
  const requests = [];
  if (rowCount != null && neededRows > rowCount) {
    requests.push({ appendDimension: { sheetId, dimension: "ROWS", length: neededRows - rowCount } });
  }
  if (columnCount != null && neededColumns > columnCount) {
    requests.push({ appendDimension: { sheetId, dimension: "COLUMNS", length: neededColumns - columnCount } });
  }
  if (requests.length === 0) return;
  await googleJson(fetchImpl, `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, token, { requests });
}
