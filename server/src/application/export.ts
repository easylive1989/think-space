/**
 * What 匯出所有資料 writes into (the zip, in infrastructure/export/zip-writer): text it packs, and files it streams in.
 * The export service knows nothing of the zip format.
 */
export interface ZipSink {
  /** text, whole or a part at a time */
  addText(path: string, text: string | Iterable<string>): Promise<void>;
  /** false when the file could not be read to its end (what was read is in the zip) */
  addFile(path: string, chunks: Chunks): Promise<boolean>;
  finish(): Promise<void>;
}

/** a file's bytes, a chunk at a time */
export type Chunks = AsyncIterable<Uint8Array>;

/** where 匯出所有資料 reads the account's files (from disk, or R2 when missing there); undefined: not there */
export interface ExportFiles {
  /** an image as the site shows it (WebP) */
  image(id: string): Promise<Uint8Array | undefined>;
  /** a video's file extension, undefined for an unknown video */
  videoExt(id: string): string | undefined;
  video(id: string): Promise<Chunks | undefined>;
  /** a 互動頁's name and size, undefined for an unknown page */
  pageInfo(id: string): { title: string; bytes: number } | undefined;
  page(id: string): Promise<Uint8Array | undefined>;
  /** an e-book's file */
  ebook(id: string): Promise<Chunks | undefined>;
  /** a PDF article's file (文件裡上傳 PDF) */
  pdf(id: string): Promise<Chunks | undefined>;
}
