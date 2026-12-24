import { api, type PdfUploadResult } from "../api/client";
import { openPdf, type PDFDocumentProxy } from "../books/pdfjs";
import { cleanPdfQuote } from "../books/quote";
import { fileStem, fitPdfWords } from "./doc-upload";

/** a PDF that pdf.js cannot open (not a PDF, broken, or locked with a password) */
class UnreadablePdf extends Error {
  constructor() { super("unreadable_pdf"); }
}

const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** the PDF's own title (its XMP first, then its info), as the 書庫 reads a book's; none when it names itself nothing */
async function ownTitle(pdf: PDFDocumentProxy): Promise<string> {
  const meta = await pdf.getMetadata().catch(() => null);
  const info = (meta?.info ?? {}) as { Title?: unknown };
  return clean(meta?.metadata?.get("dc:title")) || clean(info.Title);
}

/** one page's words as a reader reads them: lines as the page ends them joined, paragraphs kept */
async function pageWords(pdf: PDFDocumentProxy, n: number): Promise<string> {
  const page = await pdf.getPage(n);
  try {
    const content = await page.getTextContent();
    const text = content.items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join("");
    return cleanPdfQuote(text);
  } finally {
    page.cleanup();
  }
}

/**
 * 文件裡上傳 PDF: the file is read here with pdf.js (loaded for this alone), its words page by page, and sent with
 * them; named by its own title, else by its file. A scan has no words: it is uploaded all the same (read, not searched).
 */
export async function uploadPdfArticle(file: File, folderId: string | null, onProgress?: (sent: number) => void): Promise<PdfUploadResult> {
  const task = openPdf({ data: new Uint8Array(await file.arrayBuffer()) });
  let pdf: PDFDocumentProxy;
  try {
    pdf = await task.promise;
  } catch {
    void task.destroy();
    throw new UnreadablePdf();
  }
  const pages: string[] = [];
  let title = "";
  try {
    title = await ownTitle(pdf);
    for (let n = 1; n <= pdf.numPages; n++) pages.push(await pageWords(pdf, n).catch(() => ""));
  } finally {
    void task.destroy();
  }
  return api.uploadPdf({
    file, fileName: file.name, title: title || fileStem(file.name), words: fitPdfWords(pages),
    ...(folderId ? { folderId } : {}),
  }, onProgress);
}
