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
