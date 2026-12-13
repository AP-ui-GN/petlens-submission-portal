export type CsvMetadataRow = {
  fileName: string;
  dogLabel?: string;
  recordedOn?: string;
  surface?: string;
  gaitType?: string;
};

export function parseMetadataCsv(text: string): CsvMetadataRow[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];
  const header = splitCsvLine(lines[0] ?? "").map((cell) => cell.trim().toLowerCase());
  const fileIndex = header.indexOf("file");
  if (fileIndex < 0) throw new Error("The CSV needs a file column.");
  const column = (name: string) => header.indexOf(name);
  return lines.slice(1).map((line) => {
    const cells = splitCsvLine(line);
    return {
      fileName: cells[fileIndex]?.trim() ?? "",
      dogLabel: cell(cells, column("dog")),
      recordedOn: cell(cells, column("recorded_on")),
      surface: cell(cells, column("surface")),
      gaitType: cell(cells, column("gait_type")),
    };
  });
}

function cell(cells: string[], index: number) {
  if (index < 0) return undefined;
  const value = cells[index]?.trim();
  return value ? value : undefined;
}

function splitCsvLine(line: string) {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else quoted = !quoted;
    } else if (char === "," && !quoted) {
      cells.push(current);
      current = "";
    } else current += char;
  }
  cells.push(current);
  return cells;
}
