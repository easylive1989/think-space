import type Database from "better-sqlite3";
import type { ObjectStore } from "../../application/backup";
import type { EbookFiles } from "../../application/ebook-files";
import { fileObjectKeys } from "../../domain/backup";
import { isFileId, type FileStore } from "../../files/file-store";
import type { EbookFormat } from "@think/shared";
import type { VideoFiles } from "../../application/video-service";
import type { VideoFormat } from "../../domain/video";
import type { HtmlPageFiles } from "../../application/html-page-service";
import type { PdfFiles } from "../../application/pdf-service";

/**
 * Brings an image's, a book's, a video's or a 互動頁's file missing from disk back from R2. The rows are already in the
 * database, so the file's id and content do not change and nothing is queued for upload again.
 */
export function createR2FileRecovery(deps: {
  db: Database.Database; objects: ObjectStore; files: FileStore; bookFiles: EbookFiles; videoFiles?: VideoFiles; pageFiles?: HtmlPageFiles;
  pdfFiles?: PdfFiles;
}) {
  const { objects, files, bookFiles, videoFiles, pageFiles, pdfFiles } = deps;
  const pdfThere = deps.db.prepare<[string], number>("SELECT 1 FROM pdf_files WHERE id = ?").pluck();
  const formatOf = deps.db.prepare<[string], EbookFormat>("SELECT format FROM books WHERE id = ?").pluck();
  const pageThere = deps.db.prepare<[string], number>("SELECT 1 FROM html_pages WHERE id = ?").pluck();
  const videoFormatOf = deps.db.prepare<[string], VideoFormat>("SELECT format FROM videos WHERE id = ?").pluck();
  const inFlight = new Map<string, Promise<boolean>>();
  const once = (key: string, run: () => Promise<boolean>) => {
    let p = inFlight.get(key);
    if (!p) {
      p = run().catch(() => false).finally(() => inFlight.delete(key));
      inFlight.set(key, p);
    }
    return p;
  };

  return {
    image: (id: string) => once(`image:${id}`, async () => {
      const meta = isFileId(id) ? files.meta(id) : undefined;
      if (!meta) return false;
      const [displayKey, thumbKey] = fileObjectKeys({ kind: "image", id });
      const [display, thumb] = await Promise.all([objects.get(displayKey!), objects.get(thumbKey!)]);
      if (!display || !thumb) return false;
      await files.save({ display: Buffer.from(display), thumb: Buffer.from(thumb), width: meta.width, height: meta.height, sha256: meta.sha256 }, id);
      return true;
    }),

    book: (id: string) => once(`book:${id}`, async () => {
      const format = formatOf.get(id);
      if (!format) return false;
      const data = await objects.get(fileObjectKeys({ kind: "book", id, format })[0]!);
      if (!data) return false;
      await bookFiles.save(id, format, data);
      return true;
    }),

    video: (id: string) => once(`video:${id}`, async () => {
      const format = videoFormatOf.get(id);
      if (!format || !videoFiles) return false;
      const data = await objects.get(fileObjectKeys({ kind: "video", id, format })[0]!);
      if (!data) return false;
      await videoFiles.save(id, format, data);
      return true;
    }),

    page: (id: string) => once(`page:${id}`, async () => {
      if (pageThere.get(id) !== 1 || !pageFiles) return false;
      const data = await objects.get(fileObjectKeys({ kind: "page", id, format: "html" })[0]!);
      if (!data) return false;
      await pageFiles.save(id, data);
      return true;
    }),

    pdf: (id: string) => once(`pdf:${id}`, async () => {
      if (pdfThere.get(id) !== 1 || !pdfFiles) return false;
      const data = await objects.get(fileObjectKeys({ kind: "pdf", id })[0]!);
      if (!data) return false;
      await pdfFiles.save(id, data);
      return true;
    }),
  };
}
