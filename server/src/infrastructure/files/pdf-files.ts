import { join } from "node:path";
import { sizeOf, streamOf, writeWhole } from "./disk";
import type { PdfFiles } from "../../application/pdf-service";
import { isPdfId } from "../sqlite/pdf-file-store";

/** PDF articles' files in one directory (FILES_DIR/pdfs), named <id>.pdf; streamed, a range at a time if asked */
export function createDiskPdfFiles(dir: string): PdfFiles {
  const path = (id: string) => {
    if (!isPdfId(id)) throw new Error(`invalid pdf file ${JSON.stringify(id)}`);
    return join(dir, `${id}.pdf`);
  };
  return {
    save: async (id, data) => writeWhole(path(id), data),
    size: async (id) => (isPdfId(id) ? sizeOf(path(id)) : undefined),
    read: (id, range) => streamOf(path(id), range),
  };
}
