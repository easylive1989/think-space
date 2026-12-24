import type { EbookRecord } from "@think/shared";
import { t } from "../i18n";

/** how far a book was read, as the shelf says it */
export function readLabel(book: Pick<EbookRecord, "progress">): string {
  if (!book.progress) return t("books.unread");
  const percent = Math.round(book.progress.fraction * 100);
  if (percent >= 100) return t("books.finished");
  return percent === 0 ? t("books.justStarted") : t("books.readPercent", { percent });
}

export const bookPageHref = (id: string) => `/books/${encodeURIComponent(id)}`;

export const formatName = (format: EbookRecord["format"]) => (format === "pdf" ? "PDF" : "EPUB");

/** how far a book without a file was read, as the shelf says it (never the month it was finished) */
export function bookLabel(book: { percent: number }): string {
  if (book.percent >= 100) return t("books.finished");
  return book.percent === 0 ? t("books.unread") : t("books.readPercent", { percent: book.percent });
}

export const bookHref = (id: string) => `/books/listed/${encodeURIComponent(id)}`;
