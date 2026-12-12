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

export function classifyDatasetFile(name: string, size: number):
  | { kind: "video" | "document"; error: string | null }
  | { kind: "rejected"; reason: string } {
  const extension = fileExtension(name);
  if (VIDEO_EXTENSIONS.includes(extension)) {
    const error = videoFileError(name, size);
    return error ? { kind: "rejected", reason: error } : { kind: "video", error: null };
  }
  if (DOCUMENT_EXTENSIONS.includes(extension)) {
    const error = documentFileError(name, size);
    return error ? { kind: "rejected", reason: error } : { kind: "document", error: null };
  }
  return { kind: "rejected", reason: "Use a video (MP4, MOV, or AVI) or a supported document." };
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
