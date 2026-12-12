import { createWriteStream } from "node:fs";
import { open, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Entry, ZipFile } from "yauzl";
import yauzl from "yauzl";
import { archiveEntryProblem, compressionProblem, hasZipMagic } from "@/lib/archive-path";
import { classifyDatasetFile, fileExtension } from "@/lib/research-files";
import type { UploadLimits } from "@/lib/limits";
import { assertInsideDirectory } from "@/server/uploads/temp";

export type ExtractedDatasetFile = {
  name: string;
  path?: string;
  message?: string;
  kind?: "video" | "document";
};

type Budget = { entries: number; bytes: number };

export function archiveFlagsProblem(input: { encrypted: boolean; unixMode: number }) {
  if (input.encrypted) return "Archive entry is encrypted.";
  if ((input.unixMode & 0o170000) === 0o120000) return "Archive entry is a symbolic link.";
  return null;
}

export async function readLeadingBytes(filePath: string, length = 4) {
  const handle = await open(filePath, "r");
  try {
    const bytes = new Uint8Array(length);
    await handle.read(bytes, 0, length, 0);
    return bytes;
  } finally {
    await handle.close();
  }
}

export async function extractArchive(
  zipPath: string,
  destDir: string,
  limits: UploadLimits,
  depth = 0,
  budget: Budget = { entries: 0, bytes: 0 },
): Promise<ExtractedDatasetFile[]> {
  const displayName = path.basename(zipPath);
  let zip: ZipFile;
  try {
    zip = await yauzl.openPromise(zipPath, {
      lazyEntries: true,
      autoClose: false,
      decodeStrings: false,
      validateEntrySizes: true,
      strictFileNames: false,
    });
  } catch {
    return [{ name: displayName, message: "The archive is damaged." }];
  }

  try {
    const entries = await readEntries(zip);
    const files = entries.filter((entry) => !decodeEntryName(entry).endsWith("/"));
    if (budget.entries + files.length > limits.maxArchiveEntries) {
      return [{ name: displayName, message: "The archive has too many files." }];
    }
    const declared = files.reduce((sum, entry) => sum + entry.uncompressedSize, 0);
    if (budget.bytes + declared > limits.maxArchiveExpandedBytes) {
      return [{ name: displayName, message: "The archive expands beyond the submission limit." }];
    }
    budget.entries += files.length;

    const results: ExtractedDatasetFile[] = [];
    for (const entry of files) {
      const name = decodeEntryName(entry).replaceAll("\\", "/");
      const problem =
        archiveEntryProblem(name) ??
        archiveFlagsProblem({
          encrypted: entry.isEncrypted(),
          unixMode: entry.externalFileAttributes >>> 16,
        }) ??
        (!entry.canDecodeFileData() ? "The archive entry uses an unsupported compression method." : null) ??
        compressionProblem(entry.compressedSize, entry.uncompressedSize, limits.maxCompressionRatio);
      if (problem) {
        results.push({ name, message: problem });
        continue;
      }
      if (entry.uncompressedSize > limits.maxFileBytes) {
        results.push({ name, message: "This file is larger than the upload limit." });
        continue;
      }
      const destination = path.join(destDir, `entry-${randomBytes(8).toString("hex")}`);
      assertInsideDirectory(destDir, destination);
      try {
        await streamEntry(zip, entry, destination, limits.maxFileBytes);
        const info = await stat(destination);
        budget.bytes += info.size;
        if (budget.bytes > limits.maxArchiveExpandedBytes) {
          await rm(destination, { force: true });
          results.push({ name, message: "The archive expands beyond the submission limit." });
          continue;
        }
        const magic = await readLeadingBytes(destination);
        if (hasZipMagic(magic) || fileExtension(name) === ".zip") {
          if (!hasZipMagic(magic)) {
            await rm(destination, { force: true });
            results.push({ name, message: "This file is not a valid ZIP archive." });
            continue;
          }
          if (depth + 1 >= limits.maxArchiveDepth) {
            await rm(destination, { force: true });
            results.push({ name, message: "The archive is nested too deeply." });
            continue;
          }
          budget.bytes -= info.size;
          const nested = await extractArchive(destination, destDir, limits, depth + 1, budget);
          await rm(destination, { force: true });
          const prefix = name.slice(0, name.lastIndexOf("/") + 1);
          results.push(...nested.map((item) => ({ ...item, name: `${prefix}${item.name}` })));
          continue;
        }
        const classified = classifyDatasetFile(name, info.size);
        if (classified.kind === "rejected") {
          await rm(destination, { force: true });
          results.push({ name, message: classified.reason });
          continue;
        }
        results.push({ name, path: destination, kind: classified.kind });
      } catch {
        await rm(destination, { force: true });
        results.push({ name, message: "The archive is damaged." });
      }
    }
    return results;
  } finally {
    zip.close();
  }
}

function decodeEntryName(entry: Entry) {
  if (typeof entry.fileName === "string") return entry.fileName;
  const isUtf8 = (entry.generalPurposeBitFlag & 0x800) !== 0;
  return new TextDecoder(isUtf8 ? "utf-8" : "latin1").decode(entry.fileName as unknown as Uint8Array);
}

function readEntries(zip: ZipFile) {
  return new Promise<Entry[]>((resolve, reject) => {
    const entries: Entry[] = [];
    zip.on("entry", (entry: Entry) => {
      entries.push(entry);
      zip.readEntry();
    });
    zip.on("end", () => resolve(entries));
    zip.on("error", reject);
    zip.readEntry();
  });
}

function streamEntry(zip: ZipFile, entry: Entry, destination: string, maxBytes: number) {
  return new Promise<void>((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) {
        reject(error ?? new Error("The archive entry could not be read."));
        return;
      }
      let written = 0;
      const counter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          written += chunk.length;
          if (written > maxBytes) {
            callback(new Error("This file is larger than the upload limit."));
            return;
          }
          callback(null, chunk);
        },
      });
      pipeline(stream, counter, createWriteStream(destination)).then(() => resolve(), reject);
    });
  });
}

export async function fileStartsWithZipMagic(filePath: string) {
  const bytes = await readLeadingBytes(filePath);
  return hasZipMagic(bytes);
}

export async function readFileSize(filePath: string) {
  return (await stat(filePath)).size;
}

/** Used by tests that need to prove a rejected archive left no extracted payload. */
export async function directoryHasPayload(directory: string) {
  const names = await readdir(directory);
  return names.length > 0;
}
