import { currentStorage } from "@/server/storage/runtime";

export async function putStoredBytes(input: {
  container: string;
  name: string;
  bytes: Uint8Array;
  mimeType: string;
}) {
  const storage = currentStorage();
  const container = await storage.ensureContainer({ name: input.container });
  const started = await storage.beginUpload({
    container,
    storedName: input.name,
    size: input.bytes.byteLength,
    mimeType: input.mimeType,
    tags: {},
  });
  const done = await storage.uploadChunk({
    providerState: started.providerState,
    offset: 0,
    bytes: input.bytes,
    total: input.bytes.byteLength,
  });
  if (done.status !== "complete" || !done.object) throw new Error("Storage did not finish writing the object.");
  return done.object.ref.id;
}
