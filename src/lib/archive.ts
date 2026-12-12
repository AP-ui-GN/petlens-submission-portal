import { unzip } from "fflate";

const MAX_ARCHIVE_FILES = 5000;
const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_ARCHIVE_DEPTH = 8;

export class ArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArchiveError";
  }
}

export type ExpandedFile = {
  name: string;
  bytes: Uint8Array;
};

function isZipName(name: string) {
  const index = name.lastIndexOf(".");
  return index !== -1 && name.slice(index).toLowerCase() === ".zip";
}

/** Keep a relative path for display. Drop parent segments so a ZIP entry cannot disguise its name. */
export function safeArchivePath(raw: string): string | null {
  const parts = raw
    .replaceAll("\\", "/")
    .split("/")
    .filter((part) => part.length > 0 && part !== "." && part !== "..");
  if (parts.length === 0 || raw.endsWith("/") || raw.endsWith("\\")) return null;
  const base = parts[parts.length - 1];
  if (!base || base === ".DS_Store" || base.startsWith("._") || parts.includes("__MACOSX")) return null;
  const cleaned = parts.join("/").replace(/[\u0000-\u001f\u007f"\\]/g, "_");
  if (!cleaned) return null;
  return cleaned.length > 200 ? cleaned.slice(-200) : cleaned;
}

function unzipEntries(bytes: Uint8Array): Promise<Record<string, Uint8Array>> {
  return new Promise((resolve, reject) => {
    let files = 0;
    let declaredBytes = 0;
    let tooLarge = false;
    unzip(
      bytes,
      {
        filter(file) {
          if (!safeArchivePath(file.name)) return false;
          files += 1;
          declaredBytes += file.originalSize;
          if (files > MAX_ARCHIVE_FILES || declaredBytes > MAX_ARCHIVE_BYTES) {
            tooLarge = true;
            return false;
          }
          return true;
        },
      },
      (error, data) => {
        if (tooLarge) {
          reject(new ArchiveError("The ZIP is too large to open."));
          return;
        }
        if (error || !data) {
          reject(new ArchiveError("The ZIP could not be opened."));
          return;
        }
        let actualBytes = 0;
        for (const entry of Object.values(data)) actualBytes += entry.byteLength;
        if (actualBytes > MAX_ARCHIVE_BYTES) {
          reject(new ArchiveError("The ZIP is too large to open."));
          return;
        }
        resolve(data);
      },
    );
  });
}

export async function expandResearchFiles(files: ExpandedFile[], depth = 0): Promise<ExpandedFile[]> {
  const expanded: ExpandedFile[] = [];
  for (const file of files) {
    if (!isZipName(file.name)) {
      expanded.push({ name: safeArchivePath(file.name) ?? "file", bytes: file.bytes });
      continue;
    }
    if (depth >= MAX_ARCHIVE_DEPTH) throw new ArchiveError("The ZIP is nested too deeply.");
    const entries = await unzipEntries(file.bytes);
    const nested: ExpandedFile[] = [];
    for (const [entryName, bytes] of Object.entries(entries)) {
      const name = safeArchivePath(entryName);
      if (!name) continue;
      nested.push({ name, bytes });
    }
    expanded.push(...(await expandResearchFiles(nested, depth + 1)));
  }
  return expanded;
}
