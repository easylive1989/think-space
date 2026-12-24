import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { EbookFormat } from "@think/shared";
import { BookTextError, type BookTexts } from "../../application/book-texts";
import type { BookText } from "../../domain/book-text";
import { ImportError } from "../../application/page-reader";
import { inWorker } from "../web/parse-worker";

/** a big PDF takes a while to read whole: longer than a web page may */
const DEADLINE_MS = 90_000;
const isId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);

const failed = (err: unknown): never => {
  const code = (err as { code?: unknown })?.code;
  if (code === "book_unreadable" || code === "no_text") throw new BookTextError(code);
  if (err instanceof ImportError) throw new BookTextError(err.code === "busy" ? "busy" : "book_unreadable");
  throw err;
};

/**
 * Books' words, read in a worker thread from their files in `dir` (FILES_DIR/books) and kept beside them as
 * <id>.text.json: a book's file never changes, so neither does its text. `recover` brings a file missing from disk
 * back from R2. The kept text is not backed up (it is read again whenever it is missing).
 */
export function createBookTexts(dir: string, recover?: (id: string) => Promise<boolean>): BookTexts {
  const reading = new Map<string, Promise<BookText | undefined>>();
  const fileOf = async (id: string, format: EbookFormat) => {
    if (!isId(id)) return undefined;
    const path = join(dir, `${id}.${format}`);
    const there = async () => (await stat(path).catch(() => undefined))?.isFile() ?? false;
    if (await there()) return path;
    if (recover && await recover(id) && await there()) return path;
    return undefined;
  };
  const formatOf = async (id: string): Promise<EbookFormat | undefined> => {
    for (const f of ["pdf", "epub"] as const) if (await fileOf(id, f)) return f;
    return undefined;
  };

  return {
    text({ id, format }) {
      const known = reading.get(id);
      if (known) return known;
      const read = (async () => {
        const path = await fileOf(id, format);
        if (!path) return undefined;
        const kept = join(dir, `${id}.text.json`);
        try {
          return JSON.parse(await readFile(kept, "utf8")) as BookText;
        } catch {
          // not read before (or the file is damaged): read it now
        }
        const text = await inWorker("bookText", [path, format], { deadlineMs: DEADLINE_MS }).catch(failed);
        await mkdir(dir, { recursive: true });
        const tmp = `${kept}.${randomBytes(6).toString("hex")}.tmp`;
        await writeFile(tmp, JSON.stringify(text));
        await rename(tmp, kept);
        return text;
      })();
      reading.set(id, read);
      void read.finally(() => reading.delete(id)).catch(() => undefined);
      return read;
    },

    async epubCfi({ id }, chapter, start, end) {
      if ((await formatOf(id)) !== "epub") return undefined;
      const cfi = await inWorker("epubCfi", [join(dir, `${id}.epub`), chapter, start, end], { deadlineMs: DEADLINE_MS }).catch(failed);
      return cfi ?? undefined;
    },
  };
}
