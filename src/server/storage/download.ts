import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { currentStorage } from "@/server/storage/runtime";

export const HISTORICAL_FILE_UNAVAILABLE =
  "This file is a historical reference in storage that PetLens no longer uses. It is not available in the current system.";

export function isHistoricalProvider(provider: string | null | undefined) {
  return provider === "gdrive" || provider === "google";
}

export async function downloadStoredObject(objectId: string, destPath: string, provider?: string) {
  if (isHistoricalProvider(provider)) throw new Error(HISTORICAL_FILE_UNAVAILABLE);
  const storage = currentStorage();
  const stream = await storage.openRead({ provider: provider && provider !== "gdrive" ? provider : storage.name, id: objectId });
  await pipeline(Readable.fromWeb(stream as never), createWriteStream(destPath));
}
