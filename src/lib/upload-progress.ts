/** Drive resumable chunks must be multiples of 256 KiB except the final chunk. */
export const DRIVE_CHUNK_MULTIPLE = 256 * 1024;

export function uploadPercent(uploadedBytes: number, size: number) {
  if (!Number.isFinite(uploadedBytes) || !Number.isFinite(size) || size <= 0 || uploadedBytes <= 0) return 0;
  const bounded = Math.min(uploadedBytes, size);
  return Math.floor((bounded / size) * 100);
}

export function nextChunkRange(offset: number, size: number, chunkBytes = DRIVE_CHUNK_MULTIPLE) {
  if (offset < 0 || offset >= size || chunkBytes < DRIVE_CHUNK_MULTIPLE) return null;
  const aligned = offset + chunkBytes;
  const endExclusive = aligned >= size || size - offset < DRIVE_CHUNK_MULTIPLE ? size : aligned;
  if ((endExclusive - offset) % DRIVE_CHUNK_MULTIPLE !== 0 && endExclusive !== size) return null;
  return { start: offset, end: endExclusive - 1 };
}

export type StoredUpload = {
  name: string;
  size: number;
  uploadId: string;
  uploadedBytes: number;
  status: "uploading" | "uploaded" | "failed";
  fileId?: string;
};

/** Match a reselected file to an unfinished or finished server session. Name and size must both match. */
export function matchStoredUpload(file: { name: string; size: number }, sessions: StoredUpload[]) {
  return sessions.find((session) => session.name === file.name && session.size === file.size) ?? null;
}
