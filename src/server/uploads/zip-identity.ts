import { createHash } from "node:crypto";
import { isUuid } from "@/lib/ids";

export function stableEntryKey(archiveKey: string, name: string, index: number) {
  const hash = createHash("sha256").update(`${archiveKey}\0${name}\0${index}`).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function entryClientKeys(archiveKey: string, names: string[], supplied: { name?: string; clientFileKey?: string }[]) {
  const queues = new Map<string, string[]>();
  for (const item of supplied) {
    if (!item.name || !item.clientFileKey || !isUuid(item.clientFileKey)) continue;
    const list = queues.get(item.name) ?? [];
    list.push(item.clientFileKey);
    queues.set(item.name, list);
  }
  const seen = new Map<string, number>();
  return names.map((name) => {
    const index = seen.get(name) ?? 0;
    seen.set(name, index + 1);
    const provided = queues.get(name)?.[index];
    return { name, index, clientFileKey: provided ?? stableEntryKey(archiveKey, name, index) };
  });
}
