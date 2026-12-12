export type UploadLimits = {
  maxFileBytes: number;
  maxSubmissionBytes: number;
  maxArchiveEntries: number;
  maxArchiveExpandedBytes: number;
  maxCompressionRatio: number;
  maxArchiveDepth: number;
  /** How many files one request may carry, and how many requests the form runs at once. */
  uploadBatchSize: number;
};

export const defaultUploadLimits: UploadLimits = {
  maxFileBytes: 1024 * 1024 * 1024,
  maxSubmissionBytes: 8 * 1024 * 1024 * 1024,
  maxArchiveEntries: 2000,
  maxArchiveExpandedBytes: 8 * 1024 * 1024 * 1024,
  maxCompressionRatio: 100,
  maxArchiveDepth: 3,
  uploadBatchSize: 1,
};

function positiveInt(value: string | undefined, fallback: number) {
  if (!value?.trim()) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.floor(parsed);
}

export function readUploadLimits(env: NodeJS.ProcessEnv = process.env): UploadLimits {
  return {
    maxFileBytes: positiveInt(env.UPLOAD_MAX_FILE_BYTES, defaultUploadLimits.maxFileBytes),
    maxSubmissionBytes: positiveInt(env.UPLOAD_MAX_SUBMISSION_BYTES, defaultUploadLimits.maxSubmissionBytes),
    maxArchiveEntries: positiveInt(env.UPLOAD_MAX_ARCHIVE_ENTRIES, defaultUploadLimits.maxArchiveEntries),
    maxArchiveExpandedBytes: positiveInt(env.UPLOAD_MAX_ARCHIVE_EXPANDED_BYTES, defaultUploadLimits.maxArchiveExpandedBytes),
    maxCompressionRatio: positiveInt(env.UPLOAD_MAX_COMPRESSION_RATIO, defaultUploadLimits.maxCompressionRatio),
    maxArchiveDepth: positiveInt(env.UPLOAD_MAX_ARCHIVE_DEPTH, defaultUploadLimits.maxArchiveDepth),
    uploadBatchSize: positiveInt(env.UPLOAD_BATCH_SIZE, defaultUploadLimits.uploadBatchSize),
  };
}
