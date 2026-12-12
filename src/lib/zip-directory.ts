export type ZipEntryInfo = {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
};

export class ZipDirectoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipDirectoryError";
  }
}

const MAX_DIRECTORY_BYTES = 8 * 1024 * 1024;

export function readZipDirectory(bytes: Uint8Array): ZipEntryInfo[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let index = bytes.length - 22; index >= 0; index -= 1) {
    if (view.getUint32(index, true) !== 0x06054b50) continue;
    const commentLength = view.getUint16(index + 20, true);
    if (index + 22 + commentLength === bytes.length) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) throw new ZipDirectoryError("The archive is damaged.");
  const entryCount = view.getUint16(eocd + 10, true);
  const directorySize = view.getUint32(eocd + 12, true);
  const directoryOffset = view.getUint32(eocd + 16, true);
  if (entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new ZipDirectoryError("This ZIP uses ZIP64. It will be opened on the server during upload.");
  }
  if (directorySize > MAX_DIRECTORY_BYTES) {
    throw new ZipDirectoryError("The archive directory is too large to preview.");
  }
  if (directoryOffset + directorySize > bytes.length) {
    throw new ZipDirectoryError("The archive directory is outside this buffer.");
  }
  return parseCentralDirectory(bytes.subarray(directoryOffset, directoryOffset + directorySize), entryCount);
}

export async function listZipEntries(file: File): Promise<ZipEntryInfo[]> {
  const tailLength = Math.min(file.size, 65557);
  const tail = new Uint8Array(await file.slice(file.size - tailLength, file.size).arrayBuffer());
  const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocdInTail = -1;
  for (let index = tail.length - 22; index >= 0; index -= 1) {
    if (tailView.getUint32(index, true) !== 0x06054b50) continue;
    const commentLength = tailView.getUint16(index + 20, true);
    if (index + 22 + commentLength === tail.length) {
      eocdInTail = index;
      break;
    }
  }
  if (eocdInTail < 0) throw new ZipDirectoryError("The archive is damaged.");
  const entryCount = tailView.getUint16(eocdInTail + 10, true);
  const directorySize = tailView.getUint32(eocdInTail + 12, true);
  const directoryOffset = tailView.getUint32(eocdInTail + 16, true);
  if (entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new ZipDirectoryError("This ZIP uses ZIP64. It will be opened on the server during upload.");
  }
  if (directorySize > MAX_DIRECTORY_BYTES) throw new ZipDirectoryError("The archive directory is too large to preview.");
  const directory = new Uint8Array(await file.slice(directoryOffset, directoryOffset + directorySize).arrayBuffer());
  return parseCentralDirectory(directory, entryCount);
}

function parseCentralDirectory(directory: Uint8Array, entryCount: number) {
  const view = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
  const entries: ZipEntryInfo[] = [];
  let offset = 0;
  while (offset + 46 <= directory.length && entries.length < entryCount) {
    if (view.getUint32(offset, true) !== 0x02014b50) throw new ZipDirectoryError("The archive is damaged.");
    const flags = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const nameStart = offset + 46;
    const nameEnd = nameStart + nameLength;
    if (nameEnd > directory.length) throw new ZipDirectoryError("The archive is damaged.");
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) {
      throw new ZipDirectoryError("This ZIP uses ZIP64. It will be opened on the server during upload.");
    }
    const name = new TextDecoder(flags & 0x800 ? "utf-8" : "latin1").decode(directory.subarray(nameStart, nameEnd));
    if (!name.endsWith("/")) entries.push({ name, compressedSize, uncompressedSize });
    offset = nameEnd + extraLength + commentLength;
  }
  return entries;
}
