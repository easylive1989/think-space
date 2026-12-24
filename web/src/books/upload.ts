import { isQuotaFull, QUOTA_FULL } from "../api/quota";
import { api, ApiError } from "../api/client";
import { ebookMaxBytes, type EbookFormat, type EbookUploadResult } from "@think/shared";
import { t } from "../i18n";

interface FileLike { name: string; size: number; type: string }

/** what a file says it is, by its name or type; the server goes by its first bytes */
export function ebookFormatGuess(file: Pick<FileLike, "name" | "type">): EbookFormat | undefined {
  const name = file.name.toLowerCase();
  if (file.type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (file.type === "application/epub+zip" || name.endsWith(".epub")) return "epub";
  return undefined;
}

const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(1);

/** why a file is not uploaded, said before anything of it is read; undefined when it can go */
export function uploadRefusal(file: FileLike): string | undefined {
  const format = ebookFormatGuess(file);
  if (!format) return t("books.notEbook", { name: file.name });
  if (file.size === 0) return t("books.emptyFile", { name: file.name });
  const max = ebookMaxBytes(format);
  if (file.size > max) {
    return t(format === "epub" ? "books.tooBigEpub" : "books.tooBig", { name: file.name, mb: megabytes(file.size) });
  }
  return undefined;
}

const NOT_TITLES = /^(untitled|無標題|未命名|document|unknown)$/i;
const EXTENSION = /\.(pdf|epub|docx?|pages|odt|pptx?|txt|rtf)$/i;

/** as much of a title or of the authors as the book keeps (the server's domain/book.ts), so that no book is refused for it */
const FACT_MAX = 200;
const cut = (s: string) => Array.from(s).slice(0, FACT_MAX).join("");

/** the title a book gives, unless it is what writing software leaves behind; else its file's name */
export function titleFrom(given: string | undefined, fileName: string): string {
  const title = (given ?? "").replace(/^Microsoft (Word|PowerPoint) - /, "").replace(EXTENSION, "").replace(/\s+/g, " ").trim();
  if (title && !NOT_TITLES.test(title)) return cut(title);
  return cut(fileName.replace(/\.[^.]*$/, "").trim() || fileName);
}

/** the authors a book gives, on one line; undefined when it gives none */
export function authorFrom(given: string | undefined): string | undefined {
  const author = (given ?? "").replace(/\s+/g, " ").trim();
  return author ? cut(author) : undefined;
}

/** what the browser reads in a book before it is uploaded */
export interface EbookFacts { title?: string; author?: string; cover?: Blob }

/** a file the browser could not open as the book it says it is */
export class UnreadableEbook extends Error {}

/** title, author and cover, read with the book's own reader, which only loads now (the shelf never needs it) */
export async function readEbookFacts(file: Blob, format: EbookFormat): Promise<EbookFacts> {
  if (format === "epub") {
    const { readEpubFacts } = await import("./epub-facts");
    return readEpubFacts(file);
  }
  const { readPdfFacts } = await import("./pdf-facts");
  return readPdfFacts(file);
}

/** why an upload was refused, as the page says it */
function uploadFailure(err: unknown, name: string): string {
  if (err instanceof ApiError) {
    if (err.code === "book_linked") {
      const other = (err.body as { listedBook?: { title?: string } } | null)?.listedBook?.title;
      return other ? t("books.linkedTo", { title: other }) : t("books.linkedElsewhere");
    }
    if (err.code === "has_book") return t("books.hasEbook");
    if (err.code === "no_such_listed_book") return t("books.bookGone");
    if (isQuotaFull(err)) return QUOTA_FULL;
    if (err.status === 413) return t(ebookFormatGuess({ name, type: "" }) === "epub" ? "books.tooBigShortEpub" : "books.tooBigShort", { name });
    if (err.status === 415) return t("books.notEbook", { name });
    if (err.status === 401) return t("books.loggedOut");
  }
  return t("books.uploadFailedOf", { name });
}

const formatLabel = (format: EbookFormat) => (format === "pdf" ? "PDF" : "EPUB");

/** an e-book read in the browser before it is sent: what it says of itself, or why it cannot go */
export async function readEbook(file: File, onStatus: (status: string) => void): Promise<
  { ok: true; facts: EbookFacts } | { ok: false; message: string }
> {
  const refusal = uploadRefusal(file);
  if (refusal) return { ok: false, message: refusal };
  const format = ebookFormatGuess(file)!;
  onStatus(t("books.reading"));
  try {
    return { ok: true, facts: await readEbookFacts(file, format) };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof UnreadableEbook ? t("books.cantRead", { name: file.name, format: formatLabel(format) }) : t("books.readFailed", { name: file.name }),
    };
  }
}

/**
 * an e-book for a book's info: checked, read (its title, author and cover) unless that was done, uploaded and linked
 * there by the server. Says how far it got through onStatus; a refusal comes back as what the page says.
 */
export async function sendEbook(file: File, listedBookId: string, onStatus: (status: string) => void, read?: EbookFacts): Promise<
  { ok: true; result: EbookUploadResult } | { ok: false; message: string }
> {
  let facts = read;
  if (!facts) {
    const done = await readEbook(file, onStatus);
    if (!done.ok) return done;
    facts = done.facts;
  }
  onStatus(t("books.uploadingZero"));
  try {
    const result = await api.uploadEbook(
      { file, fileName: file.name, listedBookId, title: titleFrom(facts.title, file.name), author: authorFrom(facts.author), cover: facts.cover },
      (sent) => onStatus(t("books.uploading", { percent: Math.round(sent * 100) })),
    );
    return { ok: true, result };
  } catch (err) {
    return { ok: false, message: uploadFailure(err, file.name) };
  }
}
