export function parseContentRange(header: string | null, size: number) {
  if (!header) return null;
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = Number(match[3]);
  if (total !== size || start < 0 || end < start || end >= size) return null;
  return { start, end };
}

export function offsetFromRangeHeader(header: string | null) {
  if (!header) return null;
  const match = /bytes=(\d+)-(\d+)/.exec(header);
  if (!match) return null;
  return Number(match[2]) + 1;
}

export async function uploadDriveRange(
  sessionUrl: string,
  start: number,
  end: number,
  total: number,
  body: Uint8Array,
  fetchImpl: typeof fetch,
) {
  const response = await fetchImpl(sessionUrl, {
    method: "PUT",
    headers: {
      "content-length": String(end - start + 1),
      "content-range": `bytes ${start}-${end}/${total}`,
    },
    body: body as unknown as BodyInit,
  });
  if (response.status === 308) {
    const uploadedBytes = offsetFromRangeHeader(response.headers.get("range")) ?? end + 1;
    return { uploadedBytes, fileId: undefined as string | undefined };
  }
  const payload = (await response.json().catch(() => null)) as { id?: string } | null;
  if (!response.ok || !payload?.id) {
    throw new Error("Drive did not accept the upload chunk.");
  }
  return { uploadedBytes: total, fileId: payload.id };
}

/** Ask Drive how many bytes of this session are already stored. Does not send file bytes. */
export async function queryDriveOffset(sessionUrl: string, total: number, fetchImpl: typeof fetch) {
  const response = await fetchImpl(sessionUrl, {
    method: "PUT",
    headers: { "content-range": `bytes */${total}` },
  });
  if (response.status === 308) return offsetFromRangeHeader(response.headers.get("range")) ?? 0;
  if (response.ok) return total;
  throw new Error("Drive did not report the upload position.");
}
