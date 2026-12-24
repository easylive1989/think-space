import type { AiImages } from "../../application/ai-images";
import type { FileStore } from "../../files/file-store";
import { processImage, UnsupportedImageError } from "../../files/process";

/** the owner's images 白板 AI places, kept with the site's other images (as an upload from the canvas would be) */
export function createAiImages(files: FileStore): AiImages {
  return {
    async save(bytes) {
      try {
        const meta = await files.save(await processImage(Buffer.from(bytes)));
        return { fileId: meta.id, width: meta.width, height: meta.height };
      } catch (err) {
        if (err instanceof UnsupportedImageError) return undefined;
        throw err;
      }
    },
  };
}
