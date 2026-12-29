import type { EbookEdit, EbookProgress, EbookRecord, EbookSaveResult } from "@think/shared";
import {
  EPUB_MAX_BYTES, ebookFormatOf, ebookMaxBytes, editEbook, locatorFitsEbook, newEbook, recordProgress, setEbookCover, type Ebook,
} from "../domain/ebook";
import { DomainError } from "../domain/errors";
import type { EbookRepository } from "../domain/repositories";
import { trashDueBefore } from "../domain/trash";
import type { UnitOfWork } from "./unit-of-work";
import { EbookError, type EbookFiles, type ByteRange, type CoverImages } from "./ebook-files";

/** a book as the browser read it: the file, and what it found in it (title, author, a cover it drew) */
export interface EbookUpload {
  data: Uint8Array;
  title?: string;
  author?: string;
  cover?: Uint8Array;
}

/** the book made of an upload, or the one already made from the same file */
interface EbookUploaded {
  existing: boolean;
  book: EbookRecord;
}

/**
 * Use cases of the 書庫: e-books (their highlights: application/highlight-service). Only the owner reaches them (the HTTP layer answers everyone
 * else with the same 401), so nothing here takes a viewer. Nothing is parsed here: the browser reads the book, the
 * server only looks at the first bytes to know what it is.
 */
export interface EbookService {
  list(): Ebook[];
  get(id: string): Ebook | undefined;
  /**
   * keeps the file and makes a book of it; the same file uploaded before (and not deleted) returns that book instead.
   * Throws EbookError "unsupported_book" or "too_large" before anything is written. A cover that is not an image is
   * left out.
   */
  upload(input: EbookUpload): Promise<EbookUploaded>;
  /** undefined for a missing book */
  rename(id: string, title: string, base: number): EbookSaveResult | undefined;
  /** its name and/or its category (類型); undefined for a missing book */
  edit(id: string, edit: EbookEdit, base: number): EbookSaveResult | undefined;
  /** undefined for a missing book; throws EbookError "unsupported_image" */
  setCover(id: string, image: Uint8Array): Promise<Ebook | undefined>;
  /** false for a missing book; throws DomainError "locator_mismatch" for a place of the other format */
  recordProgress(id: string, progress: EbookProgress): boolean;
  /** false when missing or already deleted; its files stay 30 days (expireFiles) */
  delete(id: string): boolean;
  /** removes for good the files of the books deleted more than 30 days ago; how many books */
  expireFiles(): number;
  /** the size of the book's file; undefined when it is not on disk */
  fileSize(book: Ebook): Promise<number | undefined>;
  readFile(book: Ebook, range?: ByteRange): ReadableStream<Uint8Array>;
}

export function createEbookService(deps: {
  uow: UnitOfWork;
  books: EbookRepository;
  files: EbookFiles;
  covers: CoverImages;
  now: () => number;
  newId: () => string;
  /** removes from disk the files that went (in the background) */
  sweep?: () => Promise<void>;
}): EbookService {
  const { uow, books, files, covers } = deps;

  return {
    list: () => books.list(),
    get: (id) => books.get(id),

    async upload(input) {
      if (input.data.length > EPUB_MAX_BYTES) throw new EbookError("too_large");
      const format = ebookFormatOf(input.data);
      if (!format) throw new EbookError("unsupported_book");
      if (input.data.length > ebookMaxBytes(format)) throw new EbookError("too_large");
      // Web Crypto (Node has it too): the trial runs this in its Service Worker
      const sha256 = [...new Uint8Array(await crypto.subtle.digest("SHA-256", input.data as BufferSource))].map((b) => b.toString(16).padStart(2, "0")).join("");
      const known = books.findBySha(sha256);
      if (known) {
        // its file went missing (and R2 could not bring it back): this one is the same, so it takes its place
        if ((await files.size(known.id, known.format)) === undefined) await files.save(known.id, known.format, input.data);
        return { existing: true, book: known };
      }

      const id = deps.newId();
      // the file first: a book in the database always has its file
      await files.save(id, format, input.data);
      const coverFileId = input.cover ? await covers.save(input.cover) : undefined;
      return uow.run(() => {
        // the same file may have finished uploading meanwhile; its file stays behind, unused
        const raced = books.findBySha(sha256);
        if (raced) return { existing: true, book: raced };
        const book = newEbook(id, {
          ...(input.title !== undefined ? { title: input.title } : {}), ...(input.author !== undefined ? { author: input.author } : {}),
          format, bytes: input.data.length, sha256, ...(coverFileId ? { coverFileId } : {}),
        }, deps.now());
        books.add(book);
        return { existing: false, book };
      });
    },

    rename(id, title, base) {
      return this.edit(id, { title }, base);
    },

    edit(id, edit, base) {
      const now = deps.now();
      return uow.run(() => {
        const book = books.get(id);
        if (!book) return undefined;
        const result = editEbook(book, edit, base, now);
        if (result.ok) books.save(result.book);
        return result;
      });
    },

    async setCover(id, image) {
      if (!books.get(id)) return undefined;
      const fileId = await covers.save(image);
      if (!fileId) throw new EbookError("unsupported_image");
      const now = deps.now();
      return uow.run(() => {
        const book = books.get(id);
        if (!book) return undefined;
        const covered = setEbookCover(book, fileId, now);
        books.save(covered);
        return covered;
      });
    },

    recordProgress(id, progress) {
      const now = deps.now();
      return uow.run(() => {
        const book = books.get(id);
        if (!book) return false;
        if (!locatorFitsEbook(book, progress.locator)) throw new DomainError("locator_mismatch");
        books.save(recordProgress(book, progress, now));
        return true;
      });
    },

    delete(id) {
      const now = deps.now();
      return uow.run(() => books.remove(id, now));
    },

    expireFiles() {
      const now = deps.now();
      const n = uow.run(() => books.dropFiles(trashDueBefore(now), now));
      if (n > 0) deps.sweep?.().catch((err) => console.error("e-books: could not remove a file:", err instanceof Error ? err.message : err));
      return n;
    },

    fileSize: (book) => files.size(book.id, book.format),
    readFile: (book, range) => files.read(book.id, book.format, range),
  };
}
