import type Database from "better-sqlite3";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { BackupJob, LocalFiles } from "../../application/backup";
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
  /** how many bytes the row says the file has (an image's: the one shown; its thumbnail's is not kept) */
  const bytesOf = Object.fromEntries((Object.entries({
    image: "files", book: "books", video: "videos", page: "html_pages", attachment: "agent_files", pdf: "pdf_files",
  }) as [BackupJob["kind"], string][]).map(([kind, table]) => [kind, db.prepare<[string], number>(`SELECT bytes FROM ${table} WHERE id = ?`).pluck()])) as
    Record<BackupJob["kind"], Database.Statement<[string], number>>;

  function keysOf(job: BackupJob): string[] | undefined {
    switch (job.kind) {
      case "image": return isFileId(job.id) ? fileObjectKeys({ kind: "image", id: job.id }) : undefined;
      case "attachment":
      case "pdf": return /^[0-9a-f-]{36}$/.test(job.id) ? fileObjectKeys({ kind: job.kind, id: job.id }) : undefined;
      default: {
        const format = formatOf[job.kind].get(job.id);
        if (!format || !/^[A-Za-z0-9_-]{1,64}$/.test(job.id)) return undefined;
        return fileObjectKeys(job.kind === "page" ? { kind: "page", id: job.id, format: "html" } : { kind: job.kind, id: job.id, format });
      }
    }
  }

  return {
    async objectsOf(job) {
      const keys = keysOf(job);
      const bytes = bytesOf[job.kind].get(job.id);
      if (!keys || bytes === undefined) return undefined;
      let objects;
      try {
        objects = await Promise.all(keys.map(async (key) => ({ key, data: new Uint8Array(await readFile(join(filesDir, key.slice("files/".length)))) })));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw err;
      }
      // a broken file never goes over the good copy R2 may have, nor counts as backed up
      const broken = objects.find((o, i) => o.data.length === 0 || (i === 0 && o.data.length !== bytes));
      if (broken) throw new Error(`磁碟上的檔案壞了：${broken.key} 是 ${broken.data.length} bytes，應該是 ${bytes}`);
      return objects;
    },
  };
}
