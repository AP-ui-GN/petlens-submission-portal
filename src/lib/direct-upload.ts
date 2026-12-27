export type DirectPart = { partNumber: number; url: string; start: number; end: number };
export type DirectPlan = {
  mode: "direct";
  partSize: number;
  concurrency?: number;
  putContentType?: string;
  completed?: Array<{ partNumber: number; etag: string }>;
  parts: DirectPart[];
};

export async function uploadDirectParts(
  file: Blob,
  plan: DirectPlan,
  onProgress: (uploadedBytes: number) => void,
) {
  const uploaded = new Map<number, string>();
  for (const part of plan.completed ?? []) uploaded.set(part.partNumber, part.etag);
  const pending = [...plan.parts];
  const concurrency = Math.max(1, plan.concurrency ?? 2);
  let completedBytes = (plan.completed ?? []).reduce((sum, part) => {
    const match = plan.parts.find((item) => item.partNumber === part.partNumber);
    return sum + (match ? match.end - match.start : plan.partSize);
  }, 0);
  onProgress(completedBytes);

  async function send(part: DirectPart) {
    let lastError = "Storage did not accept an upload part.";
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const headers = plan.putContentType ? { "content-type": plan.putContentType } : undefined;
        const response = await fetch(part.url, { method: "PUT", headers, body: file.slice(part.start, part.end) });
        if (!response.ok) {
          lastError = "Storage did not accept an upload part.";
          continue;
        }
        const etag = response.headers.get("etag");
        if (!etag) {
          lastError = "Storage did not confirm an upload part.";
          continue;
        }
        uploaded.set(part.partNumber, etag);
        completedBytes += part.end - part.start;
        onProgress(Math.min(file.size, completedBytes));
        return;
      } catch (error) {
        lastError = error instanceof Error ? error.message : lastError;
      }
    }
    throw new Error(lastError);
  }

  const workers = Array.from({ length: Math.min(concurrency, pending.length || 1) }, async () => {
    while (pending.length > 0) {
      const part = pending.shift();
      if (part) await send(part);
    }
  });
  await Promise.all(workers);
  return [...uploaded.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([partNumber, etag]) => ({ partNumber, etag }));
}
