/**
 * A PDF article's words (文件裡上傳 PDF, 2026-12-05): read in the browser as the PDF is uploaded, page by page, and
 * kept as the article's body so that search, mentions' 被提到, an article card and 問 AI read them. Plain text: a form
 * feed between pages, never markdown (nothing in it is a mention, a colour or a link).
 */
import { htmlText } from "./html-text";
import { markdownAsText } from "./markdown-text";
import { plainText } from "./text-color";

/** between one page's words and the next's */
export const PDF_PAGE_BREAK = "\f";

/** the pages' words, as they were read (page 1 first) */
export const pdfPages = (body: string): string[] => (body ? body.split(PDF_PAGE_BREAK) : []);

/** pages' words as kept: no control characters but line breaks, each page trimmed */
export const pdfBody = (pages: readonly string[]): string =>
  pages.map((p) => p.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").split("\n").map((line) => line.trimEnd()).join("\n").trim()).join(PDF_PAGE_BREAK);

/** the words, a blank line between pages, to search and to read */
export const pdfText = (body: string): string => pdfPages(body).filter((p) => p.trim()).join("\n\n");

/** a PDF without words (a scan): only its title is found */
export const pdfHasWords = (body: string): boolean => /\S/.test(body.replaceAll(PDF_PAGE_BREAK, ""));

/** what any article reads as, without its markup: an HTML page's words, a PDF's, a markdown article's */
export function articleWords(a: { body: string; format?: string | null }): string {
  if (a.format === "html") return htmlText(a.body);
  if (a.format === "pdf") return pdfText(a.body);
  return markdownAsText(plainText(a.body));
}
