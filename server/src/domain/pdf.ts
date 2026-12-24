/**
 * 文件裡上傳 PDF (2026-12-05, docs/superpowers/specs/2026-12-05-docs-upload-design.md): what a PDF article's file may be.
 * Told by its first bytes (never its name): the header "%PDF-" within the first 1024 bytes, as readers allow.
 */
import { PDF_ARTICLE_MAX_BYTES } from "@think/shared";

export { PDF_ARTICLE_MAX_BYTES };

export type PdfProblem = "not_pdf" | "too_large";

const HEADER = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const LOOK = 1024;

export function checkPdf(data: Uint8Array): PdfProblem | undefined {
  if (data.length > PDF_ARTICLE_MAX_BYTES) return "too_large";
  const end = Math.min(data.length, LOOK) - HEADER.length;
  for (let i = 0; i <= end; i++) {
    if (HEADER.every((b, j) => data[i + j] === b)) return undefined;
  }
  return "not_pdf";
}
