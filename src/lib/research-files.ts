const VIDEO_EXTENSIONS = [".mp4", ".mov", ".avi", ".zip"];
const DOCUMENT_EXTENSIONS = [".pdf", ".doc", ".docx", ".txt", ".csv", ".xls", ".xlsx", ".ppt", ".pptx"];

export function fileExtension(name: string) {
  const index = name.lastIndexOf(".");
  return index === -1 ? "" : name.slice(index).toLowerCase();
}

export function videoFileError(name: string, size: number) {
  if (!VIDEO_EXTENSIONS.includes(fileExtension(name))) {
    return "Use MP4, MOV, AVI, or ZIP.";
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
