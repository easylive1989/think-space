import { join } from "node:path";
import { bytesOf, sizeOf, streamOf, writeWhole } from "./disk";
import type { EbookFormat } from "@think/shared";
import type { EbookFiles, CoverImages } from "../../application/ebook-files";
import type { FileStore } from "../../files/file-store";
import { processImage, UnsupportedImageError } from "../../files/process";

/** a book id is letters, digits, - and _ only: anything else never reaches the filesystem */
const isEbookId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);

/** books' files in one directory, named by the book's id and format */
export function createDiskEbookFiles(dir: string): EbookFiles {
  const path = (id: string, format: EbookFormat) => {
    if (!isEbookId(id) || (format !== "pdf" && format !== "epub")) throw new Error(`invalid book file ${JSON.stringify(id)}`);
    return join(dir, `${id}.${format}`);
  };
  return {
    save: async (id, format, data) => writeWhole(path(id, format), data),
    size: async (id, format) => (isEbookId(id) ? sizeOf(path(id, format)) : undefined),
    bytes: async (id, format) => (isEbookId(id) ? bytesOf(path(id, format)) : undefined),
    read: (id, format, range) => streamOf(path(id, format), range),
  };
}

/** covers go through the same processing as uploaded images */
export function createCoverImages(files: FileStore): CoverImages {
  return {
    async save(image) {
      try {
        return (await files.save(await processImage(Buffer.from(image)))).id;
      } catch (err) {
        if (err instanceof UnsupportedImageError) return undefined;
        throw err;
      }
    },
  };
}
