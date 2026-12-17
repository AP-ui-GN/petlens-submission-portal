import { zipSync } from "fflate";

export type BrowserFile = { name: string; mimeType: string; buffer: Buffer };

function mp4(label: string): BrowserFile {
  return {
    name: label.endsWith(".mp4") ? label : `${label}.mp4`,
    mimeType: "video/mp4",
    buffer: Buffer.concat([Buffer.from("\0\0\0\x18ftypisom"), Buffer.from(label)]),
  };
}

export function videoBatch(count: number): BrowserFile[] {
  return Array.from({ length: count }, (_, index) => mp4(index < 2 ? `walk-${index}` : `clip-${index}`)).map((file, index) =>
    index < 2 ? { ...file, name: "walk.mp4" } : file,
  );
}

export function pdfFile(): BrowserFile {
  return { name: "protocol.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\nprotocol for the walkway trial\n") };
}

export function zipFile(): BrowserFile {
  const nested = Buffer.concat([Buffer.from("\0\0\0\x18ftypisom"), Buffer.from("nested-video")]);
  return { name: "trials.zip", mimeType: "application/zip", buffer: Buffer.from(zipSync({ "nested.mp4": nested })) };
}
