import { EPUB } from "foliate-js/epub.js";
import { BlobReader, BlobWriter, configure, TextWriter, ZipReader } from "foliate-js/vendor/zip.js";
import { guardEbookDocuments } from "./epub-sanitize";

export type { EPUB };

/**
 * An EPUB, opened with foliate-js: its zip is read in place, a file at a time as it is needed. Only EPUB (foliate-js
 * also reads MOBI, FB2 and comic books, which this site does not take). Throws when the file is not one.
 */
export async function openEpub(file: Blob): Promise<EPUB> {
  // zip.js would unzip in a worker it makes from a blob: URL, which the site's CSP does not let run
  configure({ useWebWorkers: false });
  const zip = new ZipReader(new BlobReader(file));
  const entries = new Map((await zip.getEntries()).map((e) => [e.filename, e]));
  const book = await new EPUB({
    loadText: (name) => entries.get(name)?.getData(new TextWriter()) ?? null,
    loadBlob: (name, type) => entries.get(name)?.getData(new BlobWriter(type)) ?? null,
    getSize: (name) => entries.get(name)?.uncompressedSize ?? 0,
  }).init();
  if (book.sections.length === 0) throw new Error("an EPUB with nothing to read");
  guardEbookDocuments(book);
  return book;
}
