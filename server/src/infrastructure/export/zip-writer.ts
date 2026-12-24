import { crc32, createDeflateRaw } from "node:zlib";
import { once } from "node:events";
import type { Chunks, ZipSink } from "../../application/export";

const MAX32 = 0xffffffff;
/** bit 3: sizes and CRC follow the data (written as it streams); bit 11: names are UTF-8 */
const FLAGS = 0x0808;

/** where the zip goes, a chunk at a time; a returned promise holds the next chunk back (the client reads slower) */
export interface ZipOutput { write(chunk: Uint8Array): Promise<void> | void }

interface Entry { name: Buffer; crc: number; compressed: number; size: number; method: number; offset: number }

/**
 * A zip written as it goes (匯出所有資料): each entry's header, its data, then a data descriptor, so nothing is held in
 * memory but the entry being packed. Text is deflated, files (already compressed: WebP, MP4, PDF, EPUB) stored.
 * ZIP64 records are added once the zip passes 4 GB (`limit`, smaller in tests); a single entry stays under 4 GB.
 */
export class ZipWriter implements ZipSink {
  private offset = 0;
  private readonly entries: Entry[] = [];
  private readonly time: number;
  private readonly date: number;

  constructor(private readonly out: ZipOutput, now: number, private readonly limit = MAX32) {
    // DOS time, Taipei's clock (what people unzipping it see)
    const t = new Date(now + 8 * 3600_000);
    this.time = (t.getUTCHours() << 11) | (t.getUTCMinutes() << 5) | Math.floor(t.getUTCSeconds() / 2);
    this.date = ((Math.max(1980, t.getUTCFullYear()) - 1980) << 9) | ((t.getUTCMonth() + 1) << 5) | t.getUTCDate();
  }

  /** text deflated as it comes, a part at a time (data.json is written so, never as one string) */
  async addText(path: string, text: string | Iterable<string>): Promise<void> {
    const entry = await this.begin(path, 8);
    const deflate = createDeflateRaw();
    const packed: Buffer[] = [];
    deflate.on("data", (chunk: Buffer) => packed.push(chunk));
    const flush = async () => {
      for (const chunk of packed.splice(0)) {
        compressed += chunk.length;
        await this.put(chunk);
      }
    };
    let crc = 0, size = 0, compressed = 0;
    for (const part of typeof text === "string" ? [text] : text) {
      const data = Buffer.from(part, "utf8");
      if (data.length === 0) continue;
      crc = crc32(data, crc);
      size += data.length;
      if (size >= MAX32) throw new Error(`zip entry too large: ${path}`);
      await new Promise<void>((resolve, reject) => deflate.write(data, (err) => (err ? reject(err) : resolve())));
      await flush();
    }
    const ended = once(deflate, "end");
    deflate.end();
    await ended;
    await flush();
    await this.end(entry, crc, compressed, size);
  }

  /**
   * a file stored as it streams in; false when reading it failed partway (the entry ends with what was read, so the
   * zip stays whole). An error writing the zip itself (the browser went away) is thrown
   */
  async addFile(path: string, chunks: Chunks): Promise<boolean> {
    const entry = await this.begin(path, 0);
    let crc = 0, size = 0, whole = true;
    const reader = chunks[Symbol.asyncIterator]();
    for (;;) {
      let next: IteratorResult<Uint8Array>;
      try {
        next = await reader.next();
      } catch {
        whole = false;
        break;
      }
      if (next.done) break;
      crc = crc32(next.value, crc);
      size += next.value.length;
      if (size >= MAX32) throw new Error(`zip entry too large: ${path}`);
      await this.put(next.value);
    }
    if (!whole) await reader.return?.().catch(() => undefined);
    await this.end(entry, crc, size, size);
    return whole;
  }

  async finish(): Promise<void> {
    const start = this.offset;
    for (const e of this.entries) {
      const far = e.offset >= this.limit;
      const extra = far ? Buffer.alloc(12) : Buffer.alloc(0);
      if (far) {
        extra.writeUInt16LE(0x0001, 0);
        extra.writeUInt16LE(8, 2);
        extra.writeBigUInt64LE(BigInt(e.offset), 4);
      }
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE((3 << 8) | 45, 4); // made by: unix, 4.5
      h.writeUInt16LE(far ? 45 : 20, 6);
      h.writeUInt16LE(FLAGS, 8);
      h.writeUInt16LE(e.method, 10);
      h.writeUInt16LE(this.time, 12);
      h.writeUInt16LE(this.date, 14);
      h.writeUInt32LE(e.crc, 16);
      h.writeUInt32LE(e.compressed, 20);
      h.writeUInt32LE(e.size, 24);
      h.writeUInt16LE(e.name.length, 28);
      h.writeUInt16LE(extra.length, 30);
      h.writeUInt32LE((0o100644 << 16) >>> 0, 38); // a plain file, rw-r--r--
      h.writeUInt32LE(far ? MAX32 : e.offset, 42);
      await this.put(Buffer.concat([h, e.name, extra]));
    }
    const size = this.offset - start;
    const count = this.entries.length;
    const big = count > 0xffff || start >= this.limit || size >= this.limit;
    if (big) {
      const at = this.offset;
      const z = Buffer.alloc(56);
      z.writeUInt32LE(0x06064b50, 0);
      z.writeBigUInt64LE(44n, 4);
      z.writeUInt16LE((3 << 8) | 45, 12);
      z.writeUInt16LE(45, 14);
      z.writeBigUInt64LE(BigInt(count), 24);
      z.writeBigUInt64LE(BigInt(count), 32);
      z.writeBigUInt64LE(BigInt(size), 40);
      z.writeBigUInt64LE(BigInt(start), 48);
      const locator = Buffer.alloc(20);
      locator.writeUInt32LE(0x07064b50, 0);
      locator.writeBigUInt64LE(BigInt(at), 8);
      locator.writeUInt32LE(1, 16);
      await this.put(Buffer.concat([z, locator]));
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(big ? 0xffff : count, 8);
    end.writeUInt16LE(big ? 0xffff : count, 10);
    end.writeUInt32LE(big ? MAX32 : size, 12);
    end.writeUInt32LE(big ? MAX32 : start, 16);
    await this.put(end);
  }

  private async begin(path: string, method: number): Promise<Entry> {
    const name = Buffer.from(path, "utf8");
    const entry: Entry = { name, crc: 0, compressed: 0, size: 0, method, offset: this.offset };
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(FLAGS, 6);
    h.writeUInt16LE(method, 8);
    h.writeUInt16LE(this.time, 10);
    h.writeUInt16LE(this.date, 12);
    h.writeUInt16LE(name.length, 26);
    await this.put(Buffer.concat([h, name]));
    return entry;
  }

  private async end(entry: Entry, crc: number, compressed: number, size: number) {
    Object.assign(entry, { crc, compressed, size });
    const d = Buffer.alloc(16);
    d.writeUInt32LE(0x08074b50, 0);
    d.writeUInt32LE(crc, 4);
    d.writeUInt32LE(compressed, 8);
    d.writeUInt32LE(size, 12);
    await this.put(d);
    this.entries.push(entry);
  }

  private async put(chunk: Uint8Array) {
    this.offset += chunk.length;
    await this.out.write(chunk);
  }
}
