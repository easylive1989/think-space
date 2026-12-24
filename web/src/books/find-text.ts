import type { FindResult } from "./reader-types";
import { t } from "../i18n";

/** what a search in a book (or a PDF article) found, as its bar says it */
export function findText(found: FindResult | null, query: string): string {
  if (!query.trim() || !found) return "";
  if (found.searching && found.total === 0) return t("books.searching");
  return found.total === 0 ? t("books.notFound") : `${found.current} / ${found.total}`;
}
