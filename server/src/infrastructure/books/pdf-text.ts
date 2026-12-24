import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { BookText } from "../../domain/book-text";
import { BookUnreadable } from "./epub-text";

/**
 * A PDF's words page by page, read in a worker thread (parse-worker.ts) with the pdf.js the reader uses (the same
 * version, its Node build): only its text, as the reader's text layer has it (each run of text, a line break where
 * pdf.js says a line ends). Nothing of the file runs: this pdf.js compiles no fonts with eval (the hole of
 * CVE-2024-4367), no fonts are loaded, no XFA forms, no scripting. Chinese text in a font the file does not embed needs pdf.js's CMaps, read from its package.
 */
const pdfjsDir = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));

export async function pdfText(data: Uint8Array): Promise<BookText> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: new Uint8Array(data), disableFontFace: true, useSystemFonts: false, enableXfa: false,
      cMapUrl: join(pdfjsDir, "cmaps") + "/", cMapPacked: true, standardFontDataUrl: join(pdfjsDir, "standard_fonts") + "/",
      verbosity: 0,
  });
  let doc;
  try {
    doc = await task.promise;
  } catch {
    await task.destroy();
    throw new BookUnreadable("book_unreadable");
  }
  try {
    const sections: BookText["sections"] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      let text = "";
      for (const item of content.items) {
        if (!("str" in item)) continue;
        text += item.str + (item.hasEOL ? "\n" : "");
      }
      sections.push({ text: text.split("\n").map((l) => l.replace(/[ \t ]+/g, " ").trim()).join("\n").replace(/\n{2,}/g, "\n").trim() });
      page.cleanup();
    }
    if (!sections.some((s) => s.text)) throw new BookUnreadable("no_text");
    const toc: BookText["toc"] = [];
    const walk = async (items: Awaited<ReturnType<typeof doc.getOutline>> | null, depth: number) => {
      for (const item of items ?? []) {
        if (toc.length >= 500) return;
        try {
          const dest = typeof item.dest === "string" ? await doc.getDestination(item.dest) : item.dest;
          const ref = Array.isArray(dest) ? dest[0] : undefined;
          const at = ref && typeof ref === "object" ? await doc.getPageIndex(ref) + 1 : typeof ref === "number" ? ref + 1 : undefined;
          const title = item.title.replace(/\s+/g, " ").trim();
          if (at && title) toc.push({ title, at });
        } catch {
          // an outline entry that points nowhere is left out
        }
        if (depth < 3) await walk(item.items, depth + 1);
      }
    };
    await walk(await doc.getOutline(), 0);
    return { format: "pdf", sections, toc };
  } finally {
    await task.destroy();
  }
}
