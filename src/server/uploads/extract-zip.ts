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
  byteCeiling = limits.maxArchiveExpandedBytes,
  displayName = path.basename(zipPath),
): Promise<ExtractedDatasetFile[]> {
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
    const allowed = limits.maxArchiveEntries - budget.entries;
    const read = await readFileEntries(zip, allowed);
    if (read.exceeded) {
      return [{ name: displayName, message: "The archive has too many files." }];
    }
    const entries = read.entries;
    budget.entries += entries.length;

    const results: ExtractedDatasetFile[] = [];
    for (const entry of entries) {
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
      if (budget.bytes + entry.uncompressedSize > byteCeiling) {
        results.push({ name, message: byteLimitMessage(byteCeiling, limits) });
        continue;
      }
      const destination = path.join(destDir, `entry-${randomBytes(8).toString("hex")}`);
      assertInsideDirectory(destDir, destination);
      try {
        await streamEntry(zip, entry, destination, limits.maxFileBytes);
        const info = await stat(destination);
        if (budget.bytes + info.size > byteCeiling) {
          await rm(destination, { force: true });
          results.push({ name, message: byteLimitMessage(byteCeiling, limits) });
          continue;
        }
        budget.bytes += info.size;
        const magic = await readLeadingBytes(destination);
        if (hasZipMagic(magic) || fileExtension(name) === ".zip") {
          if (!hasZipMagic(magic)) {
            budget.bytes -= info.size;
            await rm(destination, { force: true });
            results.push({ name, message: "This file is not a valid ZIP archive." });
            continue;
          }
          if (depth + 1 >= limits.maxArchiveDepth) {
            budget.bytes -= info.size;
            await rm(destination, { force: true });
            results.push({ name, message: "The archive is nested too deeply." });
            continue;
          }
          budget.bytes -= info.size;
          const nested = await extractArchive(destination, destDir, limits, depth + 1, budget, byteCeiling, name);
          await rm(destination, { force: true });
          const prefix = name.slice(0, name.lastIndexOf("/") + 1);
          results.push(
            ...nested.map((item) => ({
              ...item,
              name: item.name === name ? item.name : `${prefix}${item.name}`,
            })),
          );
          continue;
        }
        const classified = classifyDatasetFile(name, info.size);
        if (classified.kind === "rejected") {
          budget.bytes -= info.size;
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

function byteLimitMessage(byteCeiling: number, limits: UploadLimits) {
  if (byteCeiling < limits.maxArchiveExpandedBytes) {
    return "This file would make the submission larger than the upload limit.";
  }
  return "The archive expands beyond the submission limit.";
}

function decodeEntryName(entry: Entry) {
  if (typeof entry.fileName === "string") return entry.fileName;
  const isUtf8 = (entry.generalPurposeBitFlag & 0x800) !== 0;
  return new TextDecoder(isUtf8 ? "utf-8" : "latin1").decode(entry.fileName as unknown as Uint8Array);
}

function readFileEntries(zip: ZipFile, allowed: number) {
  return new Promise<{ entries: Entry[]; exceeded: boolean }>((resolve, reject) => {
    const entries: Entry[] = [];
    let settled = false;
    const finish = (result: { entries: Entry[]; exceeded: boolean }) => {
      if (settled) return;
      settled = true;
      zip.removeListener("entry", onEntry);
      resolve(result);
    };
    const onEntry = (entry: Entry) => {
      if (decodeEntryName(entry).endsWith("/")) {
        zip.readEntry();
        return;
      }
      if (entries.length >= allowed) {
        finish({ entries, exceeded: true });
        return;
      }
      entries.push(entry);
      zip.readEntry();
    };
    zip.on("entry", onEntry);
    zip.on("end", () => finish({ entries, exceeded: false }));
    zip.on("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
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
