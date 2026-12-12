import { ArchiveError, expandResearchFiles, type ExpandedFile } from "@/lib/archive";

const VIDEO_EXTENSIONS = [".mp4", ".mov", ".avi"];
const DOCUMENT_EXTENSIONS = [".pdf", ".doc", ".docx", ".txt", ".csv", ".xls", ".xlsx", ".ppt", ".pptx"];

export function fileExtension(name: string) {
  const index = name.lastIndexOf(".");
  return index === -1 ? "" : name.slice(index).toLowerCase();
}

export function videoFileError(name: string, size: number) {
  if (!VIDEO_EXTENSIONS.includes(fileExtension(name))) {
    return "Use MP4, MOV, or AVI.";
  }
  if (size <= 0) return "The file is empty.";
  return null;
}

export function documentFileError(name: string, size: number) {
  if (!DOCUMENT_EXTENSIONS.includes(fileExtension(name))) {
    return "Use a PDF, paper, protocol, or study file.";
  }
  if (size <= 0) return "The file is empty.";
  return null;
}

export type ClassifiedResearchFile = ExpandedFile & {
  error: string | null;
};

export function classifyResearchFiles(files: ExpandedFile[]) {
  const videos: ClassifiedResearchFile[] = [];
  const documents: ClassifiedResearchFile[] = [];
  const rejected: { name: string; reason: string }[] = [];
  for (const file of files) {
    const extension = fileExtension(file.name);
    if (VIDEO_EXTENSIONS.includes(extension)) {
      videos.push({ ...file, error: videoFileError(file.name, file.bytes.byteLength) });
    } else if (DOCUMENT_EXTENSIONS.includes(extension)) {
      documents.push({ ...file, error: documentFileError(file.name, file.bytes.byteLength) });
    } else {
      rejected.push({ name: file.name, reason: "Use a video (MP4, MOV, or AVI) or a supported document." });
    }
  }
  return { videos, documents, rejected };
}

export async function sortUploadBytes(files: ExpandedFile[]) {
  const videos: ClassifiedResearchFile[] = [];
  const documents: ClassifiedResearchFile[] = [];
  const rejected: { name: string; reason: string }[] = [];
  for (const file of files) {
    try {
      const sorted = classifyResearchFiles(await expandResearchFiles([file]));
      videos.push(...sorted.videos);
      documents.push(...sorted.documents);
      rejected.push(...sorted.rejected);
    } catch (error) {
      rejected.push({
        name: file.name,
        reason: error instanceof ArchiveError ? error.message : "The ZIP could not be opened.",
      });
    }
  }
  return { videos, documents, rejected };
}

export function mimeTypeFor(name: string) {
  switch (fileExtension(name)) {
    case ".mp4":
      return "video/mp4";
    case ".mov":
      return "video/quicktime";
    case ".avi":
      return "video/x-msvideo";
    case ".pdf":
      return "application/pdf";
    case ".txt":
      return "text/plain";
    case ".csv":
      return "text/csv";
    default:
      return "application/octet-stream";
  }
}
