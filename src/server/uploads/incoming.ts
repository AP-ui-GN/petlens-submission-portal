import { createHash, randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import Busboy from "busboy";
import { getPool } from "@/server/db/pool";
import { consumeReadable, stagedByteLength } from "@/server/uploads/staging";
import { getUpload } from "@/server/uploads/sessions";

export type ReceivedUpload = {
  fields: Record<string, string>;
  file: { name: string; path: string; truncated: boolean } | null;
};

export async function receiveSingleFile(request: Request, directory: string, maxFileBytes: number, maxFiles = 1): Promise<ReceivedUpload> {
  const contentType = request.headers.get("content-type");
  if (!contentType?.includes("multipart/form-data") || !request.body) {
    throw new Error("The upload could not be read.");
  }
  const busboy = Busboy({
    headers: { "content-type": contentType },
    limits: { files: maxFiles, fileSize: maxFileBytes, fields: 10, fieldSize: 1024 * 1024 },
    highWaterMark: 64 * 1024,
    fileHwm: 64 * 1024,
  });
  const fields: Record<string, string> = {};
  let file: ReceivedUpload["file"] = null;
  let tooManyFiles = false;
  const writes: Promise<void>[] = [];

  const finished = new Promise<void>((resolve, reject) => {
    busboy.on("field", (name: string, value: string) => {
      fields[name] = value;
    });
    busboy.on("file", (_field: string, stream: NodeJS.ReadableStream, info: { filename: string }) => {
      const destination = path.join(directory, `upload-${randomBytes(8).toString("hex")}`);
      let truncated = false;
      stream.on("limit", () => {
        truncated = true;
      });
      const record = { name: info.filename || "file", path: destination, truncated: false };
      file = record;
      writes.push(
        pipeline(stream, createWriteStream(destination)).then(() => {
          record.truncated = truncated;
        }),
      );
    });
    busboy.on("filesLimit", () => {
      tooManyFiles = true;
    });
    busboy.on("error", reject);
    busboy.on("finish", () => {
      Promise.all(writes).then(() => resolve(), reject);
    });
  });

  Readable.fromWeb(request.body as import("stream/web").ReadableStream<Uint8Array>).pipe(busboy);
  await finished;
  if (tooManyFiles) throw new Error("Send one file per request.");
  return { fields, file };
}

export async function receiveStagedFile(
  request: Request,
  maxFileBytes: number,
  openSession: (fields: Record<string, string>, filename: string) => Promise<string>,
) {
  const contentType = request.headers.get("content-type");
  if (!contentType?.includes("multipart/form-data") || !request.body) throw new Error("The upload could not be read.");
  const busboy = Busboy({
    headers: { "content-type": contentType },
    limits: { files: 1, fileSize: maxFileBytes, fields: 12, fieldSize: 1024 * 1024 },
    highWaterMark: 64 * 1024,
    fileHwm: 64 * 1024,
  });
  const fields: Record<string, string> = {};
  let filename = "file";
  let sessionId = "";
  const writes: Promise<void>[] = [];
  const finished = new Promise<void>((resolve, reject) => {
    busboy.on("field", (name: string, value: string) => {
      fields[name] = value;
    });
    busboy.on("file", (_name: string, stream: NodeJS.ReadableStream, info: { filename: string }) => {
      filename = info.filename || "file";
      writes.push(
        (async () => {
          const declared = Number(fields.size);
          if (!Number.isFinite(declared) || declared <= 0) throw new Error("The upload size is missing.");
          if (declared > maxFileBytes) throw new Error("This file is larger than the upload limit.");
          sessionId = await openSession(fields, filename);
          const existing = await getUpload(sessionId);
          if (existing?.driveFileId && existing.storageStatus === "uploaded" && !filename.toLowerCase().endsWith(".zip")) {
            const hash = createHash("sha256");
            for await (const piece of stream as Readable) hash.update(Buffer.isBuffer(piece) ? piece : Buffer.from(piece));
            if (existing.storageObjectId) {
              const stored = await getPool().query<{ sha256: Buffer | null }>("SELECT sha256 FROM storage_objects WHERE id = $1", [existing.storageObjectId]);
              const previous = stored.rows[0]?.sha256;
              if (previous && !previous.equals(hash.digest())) throw new Error("This file already has different bytes. Nothing was replaced.");
            }
            return;
          }
          if (existing && existing.uploadedBytes >= existing.size) {
            stream.resume();
            return;
          }
          await consumeReadable(sessionId, stream as Readable, 0);
          const staged = await stagedByteLength(sessionId);
          if (staged !== declared) throw new Error("The upload size did not match.");
        })(),
      );
    });
    busboy.on("error", reject);
    busboy.on("finish", () => {
      Promise.all(writes).then(() => resolve(), reject);
    });
  });
  Readable.fromWeb(request.body as import("stream/web").ReadableStream<Uint8Array>).pipe(busboy);
  await finished;
  if (!sessionId) throw new Error("The upload did not include a file.");
  return { fields, filename, sessionId };
}
