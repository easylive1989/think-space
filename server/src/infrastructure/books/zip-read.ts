import { inflateRawSync } from "node:zlib";

/** what one file of an EPUB may unpack to, and all of them together: a 50 MB book (mostly pictures, which do not shrink) is never more, a zip bomb is */
const ZIP_ENTRY_MAX = 20 * 1024 * 1024;
const ZIP_TOTAL_MAX = 250 * 1024 * 1024;

export class ZipError extends Error {}

/**
 * The files of a zip archive (an EPUB), read from its central directory: stored or deflated, each unpacked when asked
 * for and never past ZIP_ENTRY_MAX, nor all of them together past ZIP_TOTAL_MAX. Throws ZipError for what is no zip.
 */
export function readZip(data: Uint8Array): { names: string[]; read(name: string): Buffer | undefined } {
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  // the end of central directory record: within the last 64 KB (its comment) and 22 bytes
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new ZipError("not a zip");
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const entries = new Map<string, { method: number; size: number; packed: number; local: number }>();
  for (let n = 0; n < count; n++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw new ZipError("bad central directory");
    const method = buf.readUInt16LE(at + 10);
    const packed = buf.readUInt32LE(at + 20);
    const size = buf.readUInt32LE(at + 24);
    const nameLength = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30);
    const comment = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    entries.set(name, { method, size, packed, local });
    at += 46 + nameLength + extra + comment;
  }
  let unpacked = 0;
  return {
    names: [...entries.keys()],
    read(name) {
      const e = entries.get(name);
      if (!e) return undefined;
      if (e.local + 30 > buf.length || buf.readUInt32LE(e.local) !== 0x04034b50) throw new ZipError("bad entry");
      const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
      const body = buf.subarray(start, start + e.packed);
      const room = Math.min(ZIP_ENTRY_MAX, ZIP_TOTAL_MAX - unpacked);
      if (room <= 0) throw new ZipError("too much to unpack");
      let out: Buffer;
      if (e.method === 0) out = Buffer.from(body);
      else if (e.method === 8) {
        try {
          out = inflateRawSync(body, { maxOutputLength: room });
        } catch {
          throw new ZipError("cannot unpack");
        }
      } else throw new ZipError("unknown compression");
      if (out.length > room) throw new ZipError("too much to unpack");
      unpacked += out.length;
      return out;
    },
  };
}
