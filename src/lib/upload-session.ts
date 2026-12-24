export type FileOutcome = {
  name: string;
  ok: boolean;
  fileId?: string;
  message?: string;
  kind?: "video" | "document";
  size?: number;
  clientFileKey?: string;
};

export type QueueStatus = "waiting" | "uploading" | "uploaded" | "failed";

export type QueueItem = {
  key: string;
  name: string;
  sourceKey: string;
  status: QueueStatus;
  error: string | null;
  driveFileId?: string;
  kind?: "video" | "document";
};

export function sourcesToUpload(items: QueueItem[]) {
  const sources: string[] = [];
  for (const item of items) {
    if (item.status === "uploaded") continue;
    if (!sources.includes(item.sourceKey)) sources.push(item.sourceKey);
  }
  return sources;
}

export function markUploading<T extends QueueItem>(items: T[], sourceKey: string): T[] {
  return items.map((item) =>
    item.sourceKey === sourceKey && item.status !== "uploaded" ? { ...item, status: "uploading", error: null } : item,
  );
}

export function markForRetry<T extends QueueItem>(items: T[], key: string): T[] {
  const sourceKey = items.find((item) => item.key === key)?.sourceKey;
  if (!sourceKey) return items;
  return items.map((item) =>
    item.sourceKey === sourceKey && item.status === "failed" ? { ...item, status: "waiting", error: null } : item,
  );
}

export function applyUploadResult<T extends QueueItem>(items: T[], sourceKey: string, results: FileOutcome[] | null, failure?: string): T[] {
  if (failure) {
    return items.map((item) =>
      item.sourceKey === sourceKey && item.status !== "uploaded" ? { ...item, status: "failed", error: failure } : item,
    );
  }
  const outcomes = results ?? [];
  const mine = items.filter((item) => item.sourceKey === sourceKey);
  const placeholder = mine.length === 1 && outcomes.length > 0 && outcomes.every((result) => result.name !== mine[0]?.name);
  const sibling = mine[0];
  const produced: T[] = placeholder && sibling
    ? outcomes.map((result, index) => outcomeItem(sibling, sourceKey, result, index))
    : mine.map((item) => {
        const result = outcomes.find((entry) => entry.name === item.name);
        if (!result) {
          if (item.status === "uploaded") return item;
          return { ...item, status: "failed", error: "The server did not return a result for this file." };
        }
        return applyOutcome(item, result);
      });
  if (!placeholder) {
    const known = new Set(mine.map((item) => item.name));
    for (const [index, result] of outcomes.entries()) {
      if (!known.has(result.name) && sibling) produced.push(outcomeItem(sibling, sourceKey, result, mine.length + index));
    }
  }
  const output: T[] = [];
  let inserted = false;
  for (const item of items) {
    if (item.sourceKey !== sourceKey) output.push(item);
    else if (!inserted) {
      output.push(...produced);
      inserted = true;
    }
  }
  return output;
}

function applyOutcome<T extends QueueItem>(item: T, result: FileOutcome): T {
  if (result.ok && result.fileId) {
    return {
      ...item,
      status: "uploaded",
      error: null,
      driveFileId: result.fileId,
      kind: result.kind ?? item.kind,
      name: result.name,
      ...(result.clientFileKey ? { clientFileKey: result.clientFileKey } : {}),
      ...(result.size !== undefined ? { size: result.size } : {}),
    };
  }
  return { ...item, status: "failed", error: result.message || "The file was not uploaded.", driveFileId: item.driveFileId };
}

function outcomeItem<T extends QueueItem>(sibling: T, sourceKey: string, result: FileOutcome, index: number): T {
  const base = applyOutcome(
    {
      ...sibling,
      key: `${sourceKey}:${index}:${result.name}`,
      name: result.name,
      status: "uploading",
      error: null,
      driveFileId: undefined,
      ...(result.clientFileKey ? { clientFileKey: result.clientFileKey } : {}),
    },
    result,
  );
  return base;
}

export async function runUploadQueue<T extends QueueItem>(
  items: T[],
  batchSize: number,
  upload: (sourceKey: string) => Promise<FileOutcome[]>,
  onUpdate?: (items: T[]) => void,
  onlySources?: string[],
) {
  let current = items;
  const sources = sourcesToUpload(current).filter((sourceKey) => !onlySources || onlySources.includes(sourceKey));
  const size = Math.max(1, Math.floor(batchSize));
  for (let index = 0; index < sources.length; index += size) {
    const batch = sources.slice(index, index + size);
    for (const sourceKey of batch) current = markUploading(current, sourceKey);
    onUpdate?.(current);
    const settled = await Promise.all(
      batch.map(async (sourceKey) => {
        try {
          return { sourceKey, results: await upload(sourceKey) };
        } catch (error) {
          const message = error instanceof Error && error.message ? error.message : "The file was not uploaded.";
          return { sourceKey, failure: message };
        }
      }),
    );
    for (const result of settled) {
      if ("failure" in result) current = applyUploadResult(current, result.sourceKey, null, result.failure);
      else current = applyUploadResult(current, result.sourceKey, result.results);
    }
    onUpdate?.(current);
  }
  return current;
}
