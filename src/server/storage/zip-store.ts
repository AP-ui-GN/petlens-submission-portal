import { open } from "node:fs/promises";
import { crc32 } from "node:zlib";

type Entry = { name: string; path: string; size: number; crc: number; offset: number };

export async function writeStoredZip(destination: string, files: Array<{ name: string; path: string }>) {
  const handle = await open(destination, "w");
  const entries: Entry[] = [];
  let offset = 0;
  try {
    for (const file of files) {
      const data = await open(file.path, "r");
      try {
        const stat = await data.stat();
        const name = Buffer.from(file.name, "utf8");
        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50, 0);
        header.writeUInt16LE(20, 4);
        header.writeUInt16LE(0, 6);
        header.writeUInt16LE(0, 8);
        header.writeUInt16LE(0, 10);
        header.writeUInt16LE(0, 12);
        header.writeUInt32LE(0, 14);
        header.writeUInt32LE(0, 18);
        header.writeUInt32LE(stat.size, 22);
        header.writeUInt16LE(name.length, 26);
        header.writeUInt16LE(0, 28);
        await handle.write(header);
        await handle.write(name);
        let crc = 0;
        const stream = data.createReadStream();
        for await (const chunk of stream) {
          const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          crc = crc32(bytes, crc);
          await handle.write(bytes);
        }
        const size = stat.size;
        // Rewrite CRC and sizes in the local header now that the file has been read.
        const patch = Buffer.alloc(12);
        patch.writeUInt32LE(crc >>> 0, 0);
        patch.writeUInt32LE(size, 4);
        patch.writeUInt32LE(size, 8);
        await handle.write(patch, 0, 12, offset + 14);
        entries.push({ name: file.name, path: file.path, size, crc: crc >>> 0, offset });
        offset += 30 + name.length + size;
      } finally {
        await data.close();
      }
    }
    const centralStart = offset;
    for (const entry of entries) {
      const name = Buffer.from(entry.name, "utf8");
      const header = Buffer.alloc(46);
      header.writeUInt32LE(0x02014b50, 0);
      header.writeUInt16LE(20, 4);
      header.writeUInt16LE(20, 6);
      header.writeUInt16LE(0, 8);
      header.writeUInt16LE(0, 10);
      header.writeUInt16LE(0, 12);
      header.writeUInt16LE(0, 14);
      header.writeUInt32LE(entry.crc, 16);
      header.writeUInt32LE(entry.size, 20);
      header.writeUInt32LE(entry.size, 24);
      header.writeUInt16LE(name.length, 28);
      header.writeUInt16LE(0, 30);
      header.writeUInt16LE(0, 32);
      header.writeUInt16LE(0, 34);
      header.writeUInt16LE(0, 36);
      header.writeUInt32LE(0, 38);
      header.writeUInt32LE(entry.offset, 42);
      await handle.write(header);
      await handle.write(name);
      offset += 46 + name.length;
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(offset - centralStart, 12);
    end.writeUInt32LE(centralStart, 16);
    end.writeUInt16LE(0, 20);
    await handle.write(end);
  } finally {
    await handle.close();
  }
}
