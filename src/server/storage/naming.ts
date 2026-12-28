export function sanitizeFilename(name: string) {
  const base = (name.split(/[/\\]/).pop() ?? "file").normalize("NFC");
  const cleaned = base.replace(/[\u0000-\u001f]/g, "").replace(/[/\\]/g, "_").replace(/\s+/g, " ").trim();
  const safe = cleaned || "file";
  const max = 120;
  if (safe.length <= max) return safe;
  const dot = safe.lastIndexOf(".");
  if (dot <= 0 || safe.length - dot > 12) return safe.slice(0, max);
  const extension = safe.slice(dot);
  return `${safe.slice(0, max - extension.length)}${extension}`;
}

/** Stored names include the file public id so two files can share an original name. */
export function storedObjectName(publicId: string, original: string) {
  return `${publicId}/${sanitizeFilename(original)}`;
}
