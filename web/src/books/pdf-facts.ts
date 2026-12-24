import { canvasImage, coverCanvas } from "./cover-image";
import { openPdf, type PDFDocumentProxy } from "./pdfjs";
import { UnreadableEbook, type EbookFacts } from "./upload";

/** how wide a cover is drawn: plenty for the shelf's thumb (the server keeps a display and a thumb size) */
const COVER_WIDTH = 600;
/** a page far taller than a book's is cut, not drawn whole */
const COVER_MAX_HEIGHT = 1200;

const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** the first page as an image (webp where the browser makes it, else png); undefined when it cannot be drawn */
export async function drawFirstPage(pdf: PDFDocumentProxy, width = COVER_WIDTH): Promise<Blob | undefined> {
  const page = await pdf.getPage(1);
  const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
  // a page with no background of its own is white, not see-through
  const drawn = coverCanvas(Math.round(viewport.width), Math.min(Math.round(viewport.height), COVER_MAX_HEIGHT));
  if (!drawn) return undefined;
  await page.render({ canvas: drawn.canvas, canvasContext: drawn.context, viewport }).promise;
  page.cleanup();
  return canvasImage(drawn.canvas);
}

/** a PDF's title and author (its XMP first, then its info), and its first page as the cover */
export async function readPdfFacts(file: Blob): Promise<EbookFacts> {
  const task = openPdf({ data: new Uint8Array(await file.arrayBuffer()) });
  let pdf: PDFDocumentProxy;
  try {
    pdf = await task.promise;
  } catch {
    void task.destroy();
    throw new UnreadableEbook("pdf");
  }
  try {
    const meta = await pdf.getMetadata().catch(() => null);
    const info = (meta?.info ?? {}) as { Title?: unknown; Author?: unknown };
    const xmp = (key: string) => clean(meta?.metadata?.get(key));
    const title = xmp("dc:title") || clean(info.Title);
    const author = xmp("dc:creator") || clean(info.Author);
    const cover = await drawFirstPage(pdf).catch(() => undefined);
    return { ...(title ? { title } : {}), ...(author ? { author } : {}), ...(cover ? { cover } : {}) };
  } finally {
    void task.destroy();
  }
}
