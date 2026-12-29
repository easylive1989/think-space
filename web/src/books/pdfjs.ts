import * as pdfjsLib from "pdfjs-dist";
import type { DocumentInitParameters, PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist/types/src/display/api";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

/**
 * pdf.js, set up once for this site: its worker and data files come from this site (vite-pdfjs-assets), never a CDN.
 * Imported lazily (a PDF opened or uploaded, in the 書庫 or 文件), so no other page downloads pdf.js.
 */
pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const ASSETS = `/assets/pdfjs-${pdfjsLib.version}/`;

const PDF_OPTIONS = {
  // a Chinese PDF that does not carry its fonts needs the cMaps, or its text is blank
  cMapUrl: `${ASSETS}cmaps/`,
  cMapPacked: true,
  standardFontDataUrl: `${ASSETS}standard_fonts/`,
  wasmUrl: `${ASSETS}wasm/`,
  iccUrl: `${ASSETS}iccs/`,
  enableXfa: false,
} satisfies DocumentInitParameters;

/**
 * a PDF from bytes (an upload), or from the server (the reader: pdf.js asks for the ranges it needs); the task's
 * promise is the document, and destroying the task lets the document and its worker go
 */
export function openPdf(src: DocumentInitParameters & ({ data: Uint8Array } | { url: string })): PDFDocumentLoadingTask {
  return pdfjsLib.getDocument({ ...PDF_OPTIONS, ...src });
}

export { pdfjsLib };
export type { PDFDocumentProxy };
