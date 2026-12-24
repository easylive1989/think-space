/**
 * 匯出所有資料 in the trial (2026-12-19): the server's ZipWriter packs with Node's zlib, which the Service Worker does not
 * have. The trial holds at most its database and its files, so this one keeps the zip in memory and stores every entry
 * as it is (no compression): any unzip opens it, and the export service writes into it as into the server's.
 */
import type { Chunks, ZipSink } from "../../server/src/application/export";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array, crc = 0): number {
  let c = ~crc >>> 0;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

/** bit 11: names are UTF-8 */
const FLAGS = 0x0800;
/** a zip past this needs ZIP64: the trial never comes near it */
const MAX32 = 0xffffffff;

interface Entry { name: Uint8Array; crc: number; size: number; offset: number }

export class MemoryZip implements ZipSink {
  private readonly parts: Uint8Array[] = [];
  private readonly entries: Entry[] = [];
  private offset = 0;
  private readonly time: number;
  private readonly date: number;

  constructor(now: number) {
    // DOS time, Taipei's clock (what people unzipping it see), as the server's zip
    const t = new Date(now + 8 * 3600_000);
    this.time = (t.getUTCHours() << 11) | (t.getUTCMinutes() << 5) | Math.floor(t.getUTCSeconds() / 2);
    this.date = ((Math.max(1980, t.getUTCFullYear()) - 1980) << 9) | ((t.getUTCMonth() + 1) << 5) | t.getUTCDate();
  }

  async addText(path: string, text: string | Iterable<string>): Promise<void> {
    const encoder = new TextEncoder();
    const parts = (typeof text === "string" ? [text] : [...text]).map((p) => encoder.encode(p));
    this.add(path, parts);
  }

  async addFile(path: string, chunks: Chunks): Promise<boolean> {
    const parts: Uint8Array[] = [];
    let whole = true;
    try {
      for await (const chunk of chunks) parts.push(chunk);
    } catch {
      whole = false;
    }
    this.add(path, parts);
    return whole;
  }

  async finish(): Promise<void> {
    const start = this.offset;
    for (const e of this.entries) {
      const h = new DataView(new ArrayBuffer(46));
      h.setUint32(0, 0x02014b50, true);
      h.setUint16(4, (3 << 8) | 20, true); // made by: unix, 2.0
      h.setUint16(6, 20, true);
      h.setUint16(8, FLAGS, true);
      h.setUint16(10, 0, true); // stored
      h.setUint16(12, this.time, true);
      h.setUint16(14, this.date, true);
      h.setUint32(16, e.crc, true);
      h.setUint32(20, e.size, true);
      h.setUint32(24, e.size, true);
      h.setUint16(28, e.name.length, true);
      h.setUint32(38, (0o100644 << 16) >>> 0, true); // a plain file, rw-r--r--
      h.setUint32(42, e.offset, true);
      this.put(new Uint8Array(h.buffer), e.name);
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, this.entries.length, true);
    end.setUint16(10, this.entries.length, true);
    end.setUint32(12, this.offset - start, true);
    end.setUint32(16, start, true);
    this.put(new Uint8Array(end.buffer));
  }

  /** the zip, once finished */
  bytes(): Uint8Array {
    const all = new Uint8Array(this.offset);
    let at = 0;
    for (const p of this.parts) {
      all.set(p, at);
      at += p.length;
    }
    return all;
  }

  private add(path: string, parts: Uint8Array[]) {
    const name = new TextEncoder().encode(path);
    let crc = 0, size = 0;
    for (const p of parts) {
      crc = crc32(p, crc);
      size += p.length;
    }
    if (this.offset + size >= MAX32 || this.entries.length >= 0xffff) throw new Error("the trial's zip is too large");
    const entry: Entry = { name, crc, size, offset: this.offset };
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true);
    h.setUint16(4, 20, true);
    h.setUint16(6, FLAGS, true);
    h.setUint16(8, 0, true);
    h.setUint16(10, this.time, true);
    h.setUint16(12, this.date, true);
    h.setUint32(14, crc, true);
    h.setUint32(18, size, true);
    h.setUint32(22, size, true);
    h.setUint16(26, name.length, true);
    this.put(new Uint8Array(h.buffer), name, ...parts);
    this.entries.push(entry);
  }

  private put(...chunks: Uint8Array[]) {
    for (const c of chunks) {
      this.parts.push(c);
      this.offset += c.length;
    }
  }
}
