import type Database from "better-sqlite3";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { LocalFiles } from "../../application/backup";
import { fileObjectKeys } from "../../domain/backup";
import { isFileId } from "../../files/file-store";

/** images, books, videos and 互動頁 in FILES_DIR, keyed as in R2 (files/ mirrors FILES_DIR) */
export function createDiskLocalFiles(db: Database.Database, filesDir: string): LocalFiles {
  const formatOf = {
    book: db.prepare<[string], string>("SELECT format FROM books WHERE id = ?").pluck(),
    video: db.prepare<[string], string>("SELECT format FROM videos WHERE id = ?").pluck(),
    // 互動頁 are always HTML: the row says only that the page is there
    page: db.prepare<[string], string>("SELECT 'html' FROM html_pages WHERE id = ?").pluck(),
  };
  const attachment = db.prepare<[string], number>("SELECT 1 FROM agent_files WHERE id = ?").pluck();
  const pdf = db.prepare<[string], number>("SELECT 1 FROM pdf_files WHERE id = ?").pluck();
  return {
    async objectsOf(job) {
      if (job.kind === "attachment" || job.kind === "pdf") {
        if (!/^[0-9a-f-]{36}$/.test(job.id) || !(job.kind === "pdf" ? pdf : attachment).get(job.id)) return undefined;
        const key = fileObjectKeys({ kind: job.kind, id: job.id })[0]!;
        try {
          return [{ key, data: new Uint8Array(await readFile(join(filesDir, key.slice("files/".length)))) }];
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
          throw err;
        }
      }
      if (job.kind === "image" && !isFileId(job.id)) return undefined;
      const format = job.kind === "image" ? undefined : formatOf[job.kind].get(job.id);
      if (job.kind !== "image" && (!format || !/^[A-Za-z0-9_-]{1,64}$/.test(job.id))) return undefined;
      const keys = fileObjectKeys(job.kind === "image" ? { kind: "image", id: job.id }
        : job.kind === "page" ? { kind: "page", id: job.id, format: "html" } : { kind: job.kind, id: job.id, format: format! });
      try {
        return await Promise.all(keys.map(async (key) => ({ key, data: new Uint8Array(await readFile(join(filesDir, key.slice("files/".length)))) })));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw err;
      }
    },
  };
}
