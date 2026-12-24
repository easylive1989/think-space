import { BOOK_MAX_BYTES, EPUB_MAX_BYTES, ebookMaxBytes, type EbookEdit, type EbookFormat, type EbookLocator, type EbookProgress, type EbookRecord, type EbookSaveResult } from "@think/shared";

/**
 * The Ebook aggregate: an e-book on the 書庫 shelf. Its file never changes, so the only edit is a rename, which names
 * the version it was based on; recording how far it was read is not an edit (the last device to say so wins).
 */
export type Ebook = EbookRecord;

export { BOOK_MAX_BYTES, EPUB_MAX_BYTES, ebookMaxBytes };

const TITLE_MAX = 200;
const AUTHOR_MAX = 200;
const CATEGORY_MAX = 200;
const UNTITLED = "未命名";
const PAGE_MAX = 1_000_000;
const CFI_MAX = 1000;

const cut = (s: string, max: number) => Array.from(s).slice(0, max).join("");
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** the given title on one line, else 未命名 */
export function bookTitle(title: string | undefined): string {
  const given = oneLine(title ?? "");
  return given ? cut(given, TITLE_MAX) : UNTITLED;
}

const bytesOf = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const PDF_MAGIC = bytesOf("%PDF-");
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
const EPUB_MIMETYPE = bytesOf("application/epub+zip");
const MIMETYPE_NAME = bytesOf("mimetype");
const CONTAINER_NAME = bytesOf("META-INF/container.xml");
/** readers find a PDF's header within its first kilobyte */
const PDF_HEADER_WITHIN = 1024;

function startsWith(data: Uint8Array, at: number, bytes: number[]) {
  if (at + bytes.length > data.length) return false;
  return bytes.every((b, i) => data[at + i] === b);
}

function contains(data: Uint8Array, bytes: number[], end = data.length) {
  const last = Math.min(end, data.length) - bytes.length;
  for (let i = 0; i <= last; i++) {
    if (data[i] === bytes[0] && startsWith(data, i, bytes)) return true;
  }
  return false;
}

/**
 * What the file is, from its bytes alone (nothing is parsed). A PDF has its header in the first kilobyte. An EPUB is
 * a zip whose first entry is mimetype holding application/epub+zip (as the format asks), or, from tools that get
 * the order wrong, one that has META-INF/container.xml.
 */
export function ebookFormatOf(data: Uint8Array): EbookFormat | undefined {
  if (contains(data, PDF_MAGIC, PDF_HEADER_WITHIN)) return "pdf";
  if (!startsWith(data, 0, ZIP_MAGIC) || data.length < 30) return undefined;
  const nameLength = data[26]! | (data[27]! << 8);
  const extraLength = data[28]! | (data[29]! << 8);
  const stored = (data[8]! | (data[9]! << 8)) === 0;
  const firstIsMimetype = nameLength === MIMETYPE_NAME.length && startsWith(data, 30, MIMETYPE_NAME);
  if (firstIsMimetype && stored) return startsWith(data, 30 + nameLength + extraLength, EPUB_MIMETYPE) ? "epub" : undefined;
  return contains(data, CONTAINER_NAME) ? "epub" : undefined;
}

export interface NewEbook {
  title?: string;
  author?: string;
  format: EbookFormat;
  bytes: number;
  sha256: string;
  coverFileId?: string;
}

export function newEbook(id: string, input: NewEbook, now: number): Ebook {
  const author = oneLine(input.author ?? "");
  return {
    id,
    title: bookTitle(input.title),
    ...(author ? { author: cut(author, AUTHOR_MAX) } : {}),
    format: input.format,
    bytes: input.bytes,
    sha256: input.sha256,
    ...(input.coverFileId ? { coverFileId: input.coverFileId } : {}),
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
}

/** a blank title keeps the current one; a blank category (or null) takes it off */
export function editEbook(current: Ebook, edit: EbookEdit, base: number, now: number): EbookSaveResult {
  if (base !== current.version) return { ok: false, conflict: { version: current.version } };
  const { category: _, ...rest } = current;
  const category = edit.category === undefined ? current.category : cut(oneLine(edit.category ?? ""), CATEGORY_MAX) || undefined;
  return {
    ok: true,
    book: {
      ...rest,
      title: edit.title !== undefined && oneLine(edit.title) ? bookTitle(edit.title) : current.title,
      ...(category ? { category } : {}),
      version: current.version + 1,
      updatedAt: now,
    },
  };
}

export const renameEbook = (current: Ebook, title: string, base: number, now: number): EbookSaveResult =>
  editEbook(current, { title }, base, now);

/** not an edit: neither version nor updatedAt moves */
export const recordProgress = (current: Ebook, progress: EbookProgress, now: number): Ebook =>
  ({ ...current, progress, readAt: now });

/** undefined takes the cover off */
export function setEbookCover(current: Ebook, coverFileId: string | undefined, now: number): Ebook {
  const { coverFileId: _, ...rest } = current;
  return { ...rest, ...(coverFileId ? { coverFileId } : {}), updatedAt: now };
}

const isPlainObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

export const isFraction = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1;

/** a place in a book as sent by a reader: exactly the fields of one kind, within bounds */
export function isEbookLocator(x: unknown): x is EbookLocator {
  if (!isPlainObject(x)) return false;
  if (x.kind === "pdf") {
    const keys = Object.keys(x).filter((k) => k !== "kind" && k !== "page" && k !== "offset");
    return keys.length === 0 && Number.isInteger(x.page) && (x.page as number) >= 1 && (x.page as number) <= PAGE_MAX
      && (x.offset === undefined || isFraction(x.offset));
  }
  if (x.kind === "epub") {
    return Object.keys(x).length === 2 && typeof x.cfi === "string" && x.cfi.length <= CFI_MAX && /^epubcfi\(.+\)$/.test(x.cfi);
  }
  return false;
}

/** a PDF page means nothing in an EPUB, and the other way round */
export const locatorFitsEbook = (book: { format: EbookFormat }, locator: EbookLocator): boolean => locator.kind === book.format;
