export function magicByteProblem(name: string, bytes: Uint8Array) {
  const lower = name.toLowerCase();
  if (bytes.byteLength < 8) return null;
  if (lower.endsWith(".pdf")) {
    const head = Buffer.from(bytes.subarray(0, Math.min(bytes.byteLength, 5))).toString("latin1");
    if (!head.startsWith("%PDF")) return "This file does not look like a PDF.";
  }
  if (lower.endsWith(".mp4") || lower.endsWith(".mov")) {
    const head = Buffer.from(bytes.subarray(0, Math.min(bytes.byteLength, 64))).toString("latin1");
    if (!head.includes("ftyp")) return "This file does not look like an MP4 or MOV video.";
  }
  return null;
}
