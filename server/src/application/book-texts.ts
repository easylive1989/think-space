import type { EbookFormat } from "@think/shared";
import type { BookText } from "../domain/book-text";

export type BookTextErrorCode = "book_unreadable" | "no_text" | "busy";

/** a book whose words cannot be read: not a PDF or EPUB that opens, no text in it (a scan), or the server is busy */
export class BookTextError extends Error {
  constructor(public code: BookTextErrorCode) {
    super(code);
  }
}

/**
 * A book's words, read out of its file (infrastructure/books, in a worker thread) and kept, as a file never changes.
 * Only the owner's own requests (the CLI, the connector) read them.
 */
export interface BookTexts {
  /** undefined when the book's file is not on disk (nor in the backup); throws BookTextError */
  text(book: { id: string; format: EbookFormat }): Promise<BookText | undefined>;
  /**
   * the EPUB CFI of words in chapter `chapter` (0-based), from its `start`-th to before its `end`-th character that is
   * not a space; undefined when there are none. Throws BookTextError
   */
  epubCfi(book: { id: string }, chapter: number, start: number, end: number): Promise<string | undefined>;
}
