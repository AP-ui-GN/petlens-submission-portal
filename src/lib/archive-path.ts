export function archiveEntryProblem(name: string): string | null {
  if (!name || name.includes("\0") || /[\u0000-\u001f\u007f]/.test(name)) {
    return "Archive entry has an unsafe name.";
  }
  if (name.startsWith("/") || name.startsWith("\\") || /^[A-Za-z]:/.test(name)) {
    return "Archive entry has an absolute path.";
  }
  const parts = name.split(/[/\\]/);
  if (parts.some((part) => part === "..")) {
    return "Archive entry tries to leave the submission directory.";
  }
  if (parts.includes("__MACOSX") || parts.some((part) => part.startsWith("._") || part === ".DS_Store")) {
    return "This macOS metadata file is not part of the dataset.";
  }
  return null;
}

export function compressionProblem(compressedSize: number, uncompressedSize: number, maxRatio: number): string | null {
  if (uncompressedSize <= 0) return null;
  if (compressedSize <= 0 || uncompressedSize / compressedSize > maxRatio) {
    return "Archive entry expands too far for its compressed size.";
  }
  return null;
}

export function hasZipMagic(bytes: Uint8Array) {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}
