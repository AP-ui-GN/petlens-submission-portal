export type FileKeyMap = Record<string, string[]>;

export function fileFingerprint(file: { name: string; size: number; lastModified: number }, entryName: string) {
  return `${file.name}:${file.size}:${file.lastModified}:${entryName}`;
}

export function readFileKeyMap(raw: string | null): FileKeyMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const map: FileKeyMap = {};
    for (const [fingerprint, value] of Object.entries(parsed)) {
      if (typeof value === "string") map[fingerprint] = [value];
      else if (Array.isArray(value)) map[fingerprint] = value.filter((item): item is string => typeof item === "string" && item.length > 0);
    }
    return map;
  } catch {
    return {};
  }
}

/** Returns a stable id for this file, including a second file with the same name, size, and time. */
export function assignFileKey(map: FileKeyMap, fingerprint: string, taken: Set<string>, newKey: () => string) {
  const stored = map[fingerprint] ?? [];
  const existing = stored.find((key) => !taken.has(key));
  if (existing) {
    taken.add(existing);
    return { key: existing, map };
  }
  const key = newKey();
  taken.add(key);
  return { key, map: { ...map, [fingerprint]: [...stored, key] } };
}
