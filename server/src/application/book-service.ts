import type { EbookRecord, BookEdit } from "@think/shared";
import { DomainError } from "../domain/errors";
import { editBook, isMonth, newBook, attachEbook, setBookCover, type Book, type BookSaveResult, type NewBook } from "../domain/book";
import type { BookRepository } from "../domain/repositories";
import type { UnitOfWork } from "./unit-of-work";
import { EbookError, type CoverImages } from "./ebook-files";
import type { EbookUpload } from "./ebook-service";

/** an e-book uploaded for a book's info */
type BookUploadResult =
  | { ok: true; existing: boolean; book: EbookRecord; listed: Book }
  /** the same file is another book's ("book_linked", naming it), or this one has a file already ("has_book") */
  | { ok: false; error: "book_linked"; listedBook: { id: string; title: string } }
  | { ok: false; error: "has_book" };

/**
 * Books on the shelf without a file. Only the owner reaches these (the HTTP layer answers visitors with the same 401).
 */
export interface BookService {
  list(): Book[];
  get(id: string): Book | undefined;
  create(input: NewBook): Book;
  /**
   * undefined for a missing book. Throws DomainError "invalid_month" or "no_such_article"
   * (its notes must be an article that is there)
   */
  edit(id: string, edit: BookEdit, base: number): BookSaveResult | undefined;
  /** undefined for a missing book; throws EbookError "unsupported_image" */
  setCover(id: string, image: Uint8Array): Promise<Book | undefined>;
  /**
   * its file is that e-book's; undefined for a missing book. Throws DomainError "no_such_book", or "book_linked" when
   * another book has it
   */
  linkEbook(id: string, bookId: string): Book | undefined;
  /**
   * an e-book for this book: uploaded (or the one already made from the same file) and linked. undefined for a missing
   * book; throws EbookError as an upload does
   */
  uploadEbook(id: string, upload: EbookUpload): Promise<BookUploadResult | undefined>;
  /** takes its file off, and deletes the e-book; undefined for a missing book or one without a file */
  unlinkEbook(id: string): Book | undefined;
  /** false for a missing book; its e-book goes with it (the highlights stay) */
  delete(id: string): boolean;
}

export function createBookService(deps: {
  uow: UnitOfWork; books: BookRepository; articleExists: (id: string) => boolean;
  covers: CoverImages; now: () => number; newId: () => string;
  /** the shelf's e-books */
  ebooks: { exists(id: string): boolean; remove(id: string, now: number): boolean; upload(input: EbookUpload): Promise<{ existing: boolean; book: EbookRecord }> };
}): BookService {
  const { uow, books } = deps;
  return {
    list: () => books.list(),
    get: (id) => books.get(id),
    create(input) {
      const book = newBook(deps.newId(), input, deps.now());
      uow.run(() => books.add(book));
      return book;
    },
    edit(id, edit, base) {
      if (edit.finishedMonth != null && !isMonth(edit.finishedMonth)) throw new DomainError("invalid_month");
      return uow.run(() => {
        const current = books.get(id);
        if (!current) return undefined;
        if (edit.notesArticleId && !deps.articleExists(edit.notesArticleId)) throw new DomainError("no_such_article");
        const result = editBook(current, edit, base, deps.now());
        if (result.ok) books.save(result.book);
        return result;
      });
    },
    async setCover(id, image) {
      if (!books.get(id)) return undefined;
      const fileId = await deps.covers.save(image);
      if (!fileId) throw new EbookError("unsupported_image");
      return uow.run(() => {
        const current = books.get(id);
        if (!current) return undefined;
        const book = setBookCover(current, fileId, deps.now());
        books.save(book);
        return book;
      });
    },
    linkEbook(id, bookId) {
      return uow.run(() => {
        const current = books.get(id);
        if (!current) return undefined;
        if (!deps.ebooks.exists(bookId)) throw new DomainError("no_such_book");
        const holder = books.linkedTo(bookId);
        if (holder && holder !== id) throw new DomainError("book_linked");
        const book = attachEbook(current, bookId, deps.now());
        books.save(book);
        return book;
      });
    },
    async uploadEbook(id, upload) {
      const before = books.get(id);
      if (!before) return undefined;
      const { existing, book } = await deps.ebooks.upload(upload);
      return uow.run((): BookUploadResult | undefined => {
        const current = books.get(id);
        const holder = books.linkedTo(book.id);
        const holderBook = holder && holder !== id ? books.get(holder) : undefined;
        const refusal: BookUploadResult | undefined = !current ? undefined
          : current.bookId && current.bookId !== book.id ? { ok: false, error: "has_book" }
          : holderBook ? { ok: false, error: "book_linked", listedBook: { id: holderBook.id, title: holderBook.title } }
          : undefined;
        if (!current || refusal) {
          // a book made only for this one is not left behind on the shelf
          if (!existing) deps.ebooks.remove(book.id, deps.now());
          return refusal;
        }
        const listed = current.bookId === book.id ? current : attachEbook(current, book.id, deps.now());
        if (listed !== current) books.save(listed);
        return { ok: true, existing, book, listed };
      });
    },
    unlinkEbook(id) {
      return uow.run(() => {
        const current = books.get(id);
        if (!current?.bookId) return undefined;
        const now = deps.now();
        const book = attachEbook(current, undefined, now);
        books.save(book);
        deps.ebooks.remove(current.bookId, now);
        return book;
      });
    },
    delete: (id) => uow.run(() => {
      const bookId = books.get(id)?.bookId;
      const now = deps.now();
      if (!books.remove(id, now)) return false;
      if (bookId) deps.ebooks.remove(bookId, now);
      return true;
    }),
  };
}
