// pdf_viewer.mjs takes pdf.js from globalThis.pdfjsLib when it is evaluated, so ./pdfjs, which sets it, comes first
import { pdfjsLib } from "./pdfjs";

(globalThis as unknown as { pdfjsLib: typeof pdfjsLib }).pdfjsLib = pdfjsLib;

export { EventBus, FindState, LinkTarget, PDFFindController, PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
