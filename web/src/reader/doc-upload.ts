/**
 * 文件裡上傳檔案 (2026-12-05, docs/superpowers/specs/2026-12-05-docs-upload-design.md): an HTML page or a PDF chosen
 * (or dropped) in the tree becomes an article of its folder. Which kind a file is, and what an HTML page is named.
 */
import { PDF_ARTICLE_MAX_BYTES, PDF_PAGE_BREAK } from "@think/shared";

/** an HTML file is read here and posted as text: at most what an article's request takes (8 MiB, the server's limit) */
export const HTML_UPLOAD_MAX_BYTES = 8 * 1024 * 1024;
/** a PDF's file (kept as it is, beside its article) */
export const PDF_UPLOAD_MAX_BYTES = PDF_ARTICLE_MAX_BYTES;
/**
 * a PDF's words are its article's body: at most what an article holds (4,000,000 bytes as JSON, the server's limit),
 * less a little. A book of more is searched and asked about as far as this goes; it is read whole all the same
 */
const PDF_WORDS_MAX_BYTES = 3_900_000;

export type UploadKind = "html" | "pdf";

/** what the file picker offers */
export const UPLOAD_ACCEPT = ".html,.htm,.xhtml,.pdf,text/html,application/xhtml+xml,application/pdf";

/** by its name first (a file from a phone's Files app may have no type), then its type; null: neither */
export function uploadKind(file: { name: string; type: string }): UploadKind | null {
  const name = file.name.toLowerCase();
  if (/\.(html?|xhtml)$/.test(name)) return "html";
  if (name.endsWith(".pdf")) return "pdf";
  if (file.type === "text/html" || file.type === "application/xhtml+xml") return "html";
  if (file.type === "application/pdf") return "pdf";
  return null;
}

/** the file's name without its extension ("報告.final.pdf" → "報告.final"); never empty */
export function fileStem(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const stem = base.replace(/\.[^.]*$/, "").trim();
  return stem || base.trim() || name;
}

/**
 * whether an HTML page names itself (its <title>, else an <h1>), as the server names an HTML article: one that does
 * not is named by its file instead. Parsed inert (DOMParser runs nothing, loads nothing)
 */
export function htmlNamesItself(html: string): boolean {
  const doc = new DOMParser().parseFromString(html, "text/html");
  if (doc.title.trim()) return true;
  return !!doc.querySelector("h1")?.textContent?.trim();
}

/** why a file is not taken, before anything is sent; null: it may go */
export function uploadProblem(file: { name: string; type: string; size: number }): "unsupported" | "too_large" | "empty" | null {
  const kind = uploadKind(file);
  if (!kind) return "unsupported";
  if (file.size === 0) return "empty";
  if (file.size > (kind === "html" ? HTML_UPLOAD_MAX_BYTES : PDF_UPLOAD_MAX_BYTES)) return "too_large";
  return null;
}

/** files dragged in from the desktop (not a row of the tree being moved) */
export const draggingFiles = (types: readonly string[]) => types.includes("Files");

const jsonBytes = (text: string) => new TextEncoder().encode(JSON.stringify(text)).length;

/**
 * a PDF's pages' words as its article's body: form feeds between pages, cut to what an article holds (whole pages
 * first, then the last one that fits in part, at a character's edge)
 */
export function fitPdfWords(pages: readonly string[], max = PDF_WORDS_MAX_BYTES): string {
  const whole = pages.join(PDF_PAGE_BREAK);
  if (jsonBytes(whole) <= max) return whole;
  let kept = "";
  for (const [i, page] of pages.entries()) {
    const next = i === 0 ? page : `${kept}${PDF_PAGE_BREAK}${page}`;
    if (jsonBytes(next) <= max) { kept = next; continue; }
    // the last page in part: as many of its characters as fit
    const chars = Array.from(page);
    let lo = 0;
    let hi = chars.length;
    const withPart = (n: number) => (i === 0 ? "" : `${kept}${PDF_PAGE_BREAK}`) + chars.slice(0, n).join("");
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (jsonBytes(withPart(mid)) <= max) lo = mid; else hi = mid - 1;
    }
    return lo > 0 ? withPart(lo) : kept;
  }
  return kept;
}
