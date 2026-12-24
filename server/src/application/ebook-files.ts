import type { EbookFormat } from "@think/shared";

/** a byte range of a file, both ends included (as HTTP Range has it) */
export interface ByteRange { start: number; end: number }

/**
 * Where books' files are kept (infrastructure/files/book-files on disk). A book's file is written once and never
 * changed; it is kept when the book is deleted, as images are.
 */
export interface EbookFiles {
  /** written whole or not at all */
  save(id: string, format: EbookFormat, data: Uint8Array): Promise<void>;
  /** undefined when the file is not on disk */
  size(id: string, format: EbookFormat): Promise<number | undefined>;
  /** the file, or the range of it; call size first, which says it is there */
  read(id: string, format: EbookFormat, range?: ByteRange): ReadableStream<Uint8Array>;
  /** the whole file; undefined when it is not on disk */
  bytes(id: string, format: EbookFormat): Promise<Uint8Array | undefined>;
}

/** a cover the browser drew, kept as an image file like any other (display and thumb) */
export interface CoverImages {
  /** the new file's id; undefined when the bytes are not an image */
  save(image: Uint8Array): Promise<string | undefined>;
}

export type EbookErrorCode = "unsupported_book" | "too_large" | "unsupported_image";

/** an upload or a cover that cannot be taken; nothing was written */
export class EbookError extends Error {
  constructor(public code: EbookErrorCode) {
    super(code);
  }
}
