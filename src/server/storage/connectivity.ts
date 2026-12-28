import { randomBytes } from "node:crypto";
import { missingStorageEnv, readObjectStoreConfig, storageReady } from "@/server/storage/config";
import { currentStorage } from "@/server/storage/runtime";
import { S3CompatibleStorage } from "@/server/storage/adapters/s3";
import type { StorageProvider } from "@/server/storage/provider";

export const CONNECTIVITY_TEST_PREFIX = "connectivity-tests";

export type StorageConnectivityStatus =
  | "not-configured"
  | "local-refused"
  | "local-development"
  | "authentication-failure"
  | "bucket-inaccessible"
  | "write-failure"
  | "read-failure"
  | "verification-failure"
  | "delete-failure"
  | "unreachable"
  | "unavailable"
  | "operational";

export type StorageConnectivityResult = {
  ok: boolean;
  status: StorageConnectivityStatus;
  missing: string[];
  provider?: string;
  probe?: "bucket" | "write-read-delete";
  key?: string;
};

export async function verifyStorageConnectivity(): Promise<StorageConnectivityResult> {
  if (!storageReady()) {
    return { ok: false, status: "not-configured", missing: missingStorageEnv() };
  }
  let config;
  try {
    config = readObjectStoreConfig();
  } catch {
    return { ok: false, status: "not-configured", missing: missingStorageEnv() };
  }
  if (config.provider === "local") {
    if (process.env.PETLENS_ENV === "production") {
      return { ok: false, status: "local-refused", missing: missingStorageEnv() };
    }
    return { ok: true, status: "local-development", missing: [], provider: "local", probe: "bucket" };
  }
  try {
    const storage = currentStorage();
    if (!(storage instanceof S3CompatibleStorage)) {
      return { ok: false, status: "unavailable", missing: [], provider: config.provider };
    }
    await storage.checkConnectivity();
    return { ok: true, status: "operational", missing: [], provider: config.provider, probe: "bucket" };
  } catch (error) {
    return { ok: false, status: classifyStorageError(error, "bucket"), missing: [], provider: config.provider, probe: "bucket" };
  }
}

/** Writes, reads, verifies, and deletes one disposable object. Never touches submission keys. */
export async function runStorageProbe(): Promise<StorageConnectivityResult> {
  if (!storageReady()) {
    return { ok: false, status: "not-configured", missing: missingStorageEnv(), probe: "write-read-delete" };
  }
  let config;
  try {
    config = readObjectStoreConfig();
  } catch {
    return { ok: false, status: "not-configured", missing: missingStorageEnv(), probe: "write-read-delete" };
  }
  if (config.provider === "local" && process.env.PETLENS_ENV === "production") {
    return { ok: false, status: "local-refused", missing: missingStorageEnv(), provider: "local", probe: "write-read-delete" };
  }

  const token = randomBytes(16).toString("hex");
  const payload = Buffer.from(`petlens-connectivity-${token}`, "utf8");
  const key = `${CONNECTIVITY_TEST_PREFIX}/${token}.txt`;
  let storage: StorageProvider;
  try {
    storage = currentStorage();
  } catch {
    return { ok: false, status: "not-configured", missing: missingStorageEnv(), probe: "write-read-delete" };
  }

  if (storage instanceof S3CompatibleStorage) {
    try {
      await storage.checkConnectivity();
    } catch (error) {
      return { ok: false, status: classifyStorageError(error, "bucket"), missing: [], provider: config.provider, probe: "write-read-delete" };
    }
    try {
      await storage.putBytes(key, payload, "text/plain", { "petlens-probe": token });
    } catch (error) {
      return { ok: false, status: classifyStorageError(error, "write"), missing: [], provider: config.provider, probe: "write-read-delete", key };
    }
    let body: Buffer;
    try {
      body = await storage.readBytes(key);
    } catch {
      await storage.delete({ provider: storage.name, id: key }).catch(() => undefined);
      return { ok: false, status: "read-failure", missing: [], provider: config.provider, probe: "write-read-delete", key };
    }
    try {
      const head = await storage.headMetadata(key);
      if (!body.equals(payload) || head.size !== payload.byteLength || head.mimeType !== "text/plain" || head.metadata["petlens-probe"] !== token) {
        await storage.delete({ provider: storage.name, id: key }).catch(() => undefined);
        return { ok: false, status: "verification-failure", missing: [], provider: config.provider, probe: "write-read-delete", key };
      }
    } catch {
      await storage.delete({ provider: storage.name, id: key }).catch(() => undefined);
      return { ok: false, status: "verification-failure", missing: [], provider: config.provider, probe: "write-read-delete", key };
    }
    try {
      await storage.delete({ provider: storage.name, id: key });
      const leftover = await storage.stat({ provider: storage.name, id: key });
      if (leftover) {
        return { ok: false, status: "delete-failure", missing: [], provider: config.provider, probe: "write-read-delete", key };
      }
    } catch {
      return { ok: false, status: "delete-failure", missing: [], provider: config.provider, probe: "write-read-delete", key };
    }
    return { ok: true, status: "operational", missing: [], provider: config.provider, probe: "write-read-delete", key };
  }

  try {
    const container = await storage.ensureContainer({ name: CONNECTIVITY_TEST_PREFIX });
    const started = await storage.beginUpload({
      container,
      storedName: `${token}.txt`,
      size: payload.byteLength,
      mimeType: "text/plain",
      tags: { probe: token },
    });
    const written = await storage.uploadChunk({
      providerState: started.providerState,
      offset: 0,
      bytes: payload,
      total: payload.byteLength,
    });
    if (written.status !== "complete" || !written.object) {
      return { ok: false, status: "write-failure", missing: [], provider: storage.name, probe: "write-read-delete", key };
    }
    const objectId = written.object.ref.id;
    let body: Buffer;
    try {
      body = await readAll(await storage.openRead({ provider: storage.name, id: objectId }));
    } catch {
      await storage.delete({ provider: storage.name, id: objectId }).catch(() => undefined);
      return { ok: false, status: "read-failure", missing: [], provider: storage.name, probe: "write-read-delete", key };
    }
    const info = await storage.stat({ provider: storage.name, id: objectId });
    if (!body.equals(payload) || info?.size !== payload.byteLength) {
      await storage.delete({ provider: storage.name, id: objectId }).catch(() => undefined);
      return { ok: false, status: "verification-failure", missing: [], provider: storage.name, probe: "write-read-delete", key };
    }
    await storage.delete({ provider: storage.name, id: objectId });
    const leftover = await storage.stat({ provider: storage.name, id: objectId });
    if (leftover) {
      return { ok: false, status: "delete-failure", missing: [], provider: storage.name, probe: "write-read-delete", key };
    }
    return {
      ok: true,
      status: config.provider === "local" ? "local-development" : "operational",
      missing: [],
      provider: storage.name,
      probe: "write-read-delete",
      key,
    };
  } catch (error) {
    return { ok: false, status: classifyStorageError(error, "write"), missing: [], provider: storage.name, probe: "write-read-delete", key };
  }
}

export function classifyStorageError(error: unknown, phase: "bucket" | "write"): StorageConnectivityStatus {
  const name = errorName(error);
  const status = errorStatus(error);
  if (["InvalidAccessKeyId", "SignatureDoesNotMatch", "InvalidToken", "ExpiredToken", "AuthorizationHeaderMalformed", "Unknown", "UnknownError"].includes(name) || status === 401 || status === 403) {
    return "authentication-failure";
  }
  if (["NoSuchBucket", "NotFound", "AccessDenied", "AllAccessDisabled", "Forbidden"].includes(name) || status === 404) {
    return "bucket-inaccessible";
  }
  if (phase === "write") return "write-failure";
  if (name === "TimeoutError" || name === "NetworkingError" || /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|fetch failed/i.test(errorMessage(error))) {
    return "unreachable";
  }
  return "unreachable";
}

function errorName(error: unknown) {
  if (error && typeof error === "object" && "name" in error && typeof error.name === "string") return error.name;
  if (error && typeof error === "object" && "Code" in error && typeof error.Code === "string") return error.Code;
  return "";
}

function errorStatus(error: unknown) {
  if (error && typeof error === "object" && "$metadata" in error) {
    const metadata = (error as { $metadata?: { httpStatusCode?: number } }).$metadata;
    return metadata?.httpStatusCode;
  }
  return undefined;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "";
}

async function readAll(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  while (true) {
    const piece = await reader.read();
    if (piece.done) break;
    chunks.push(Buffer.from(piece.value));
  }
  return Buffer.concat(chunks);
}
