import type Database from "better-sqlite3";
import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { isFileId } from "../../files/file-id";
import { droppedFile } from "../sqlite/backup-store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FORMAT = /^[a-z0-9]{1,8}$/;

/**
 * Removes from disk the images, videos and 互動頁 that left with what left the trash, and deleted e-books' files (file_drops; an AI message's
 * attachments are agent-attachments.ts's). With R2 the row stays for the backup to remove the copy there too.
 * filesDir is FILES_DIR: images in it, videos in videos/, 互動頁 in pages/, e-books in books/ (each
 * with the words read out of it, books/ebook-texts.ts).
 */
export function createDroppedFiles(db: Database.Database, filesDir: string, withR2: boolean): { sweep(): Promise<void> } {
  const drops = db.prepare<[], { kind: string; id: string }>(
    "SELECT kind, id FROM file_drops WHERE kind IN ('image', 'video', 'page', 'pdf', 'book') AND on_disk = 1 LIMIT 500");
  const offDisk = db.prepare("UPDATE file_drops SET on_disk = 0 WHERE kind = ? AND id = ?");
  const forget = db.prepare("DELETE FROM file_drops WHERE kind = ? AND id = ?");
  const pathsOf = (kind: string, id: string): string[] => {
    const file = droppedFile(kind, id);
    if (!file) return [];
    if (file.kind === "image") return isFileId(file.id) ? [join(filesDir, `${file.id}.display.webp`), join(filesDir, `${file.id}.thumb.webp`)] : [];
    if (file.kind === "video") return UUID.test(file.id) && FORMAT.test(file.format) ? [join(filesDir, "videos", `${file.id}.${file.format}`)] : [];
    if (file.kind === "book") {
      return UUID.test(file.id) && FORMAT.test(file.format) ? [join(filesDir, "books", `${file.id}.${file.format}`), join(filesDir, "books", `${file.id}.text.json`)] : [];
    }
    if (file.kind === "page") return UUID.test(file.id) ? [join(filesDir, "pages", `${file.id}.html`)] : [];
    if (file.kind === "pdf") return UUID.test(file.id) ? [join(filesDir, "pdfs", `${file.id}.pdf`)] : [];
    return [];
  };

  return {
    async sweep() {
      for (const { kind, id } of drops.all()) {
        for (const path of pathsOf(kind, id)) {
          await unlink(path).catch((err: NodeJS.ErrnoException) => { if (err.code !== "ENOENT") throw err; });
        }
        if (withR2) offDisk.run(kind, id);
        else forget.run(kind, id);
      }
    },
  };
}
