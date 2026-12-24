import type { CleanHtml } from "../domain/article";

/**
 * Takes an HTML page apart and keeps what is safe to show (infrastructure/web/html-clean): nothing in it may run.
 * Throws ImportError("too_large") when it takes too long.
 */
export interface HtmlCleaner {
  clean(html: string): Promise<CleanHtml>;
}
