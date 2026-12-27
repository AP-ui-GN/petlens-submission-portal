export function parseContentRange(header: string | null, total: number) {
  if (!header) return null;
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const size = Number(match[3]);
  if (![start, end, size].every(Number.isInteger) || size !== total || start < 0 || end < start || end >= size) return null;
  return { start, end, size };
}

export function parseByteRange(header: string | null, size: number) {
  if (!header?.startsWith("bytes=") || size <= 0) return undefined;
  const match = /^bytes=(\d+)-(\d*)$/.exec(header.trim());
  if (!match) return undefined;
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= size) return undefined;
  return { start, end: Math.min(end, size - 1) };
}
