/**
 * A picture put into the trial (2026-12-19), made into what the server makes with sharp (server/src/files/process.ts):
 * a display file at most 2048 on its long edge and a 400 thumbnail, both drawn again (so nothing in the upload, an SVG's
 * script, reaches the site), in the Service Worker with createImageBitmap and an OffscreenCanvas. WebP where the browser
 * can write it, JPEG where it cannot (Safari). An animated GIF keeps its first frame.
 */

export interface TrialImage {
  display: Uint8Array;
  thumb: Uint8Array;
  /** what display and thumb are (image/webp, else image/jpeg) */
  type: string;
  width: number;
  height: number;
  sha256: string;
}

export type ImageMaker = (upload: Blob) => Promise<TrialImage>;

export class UnreadableImage extends Error {}

const DISPLAY_EDGE = 2048;
const THUMB_EDGE = 400;
/** under the server's display limit, with headroom */
const DISPLAY_MAX_BYTES = 4_800_000;
const QUALITIES = [0.82, 0.7, 0.6, 0.5];
/** larger inputs are refused rather than risk the tab's memory (the server's limit) */
const MAX_INPUT_PIXELS = 50_000_000;

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function draw(bitmap: ImageBitmap, edge: number, quality: number): Promise<{ blob: Blob; width: number; height: number }> {
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new UnreadableImage("no 2d context");
  ctx.drawImage(bitmap, 0, 0, width, height);
  let blob = await canvas.convertToBlob({ type: "image/webp", quality });
  // a browser that cannot write WebP gives a PNG: a JPEG is far smaller (a picture's transparency turns black there,
  // so it is drawn on white first)
  if (blob.type !== "image/webp") {
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
  }
  return { blob, width, height };
}

export const makeImage: ImageMaker = async (upload) => {
  let bitmap: ImageBitmap;
  try {
    // the EXIF orientation a phone's camera writes is honoured, as sharp's rotate() does
    bitmap = await createImageBitmap(upload, { imageOrientation: "from-image" });
  } catch (err) {
    throw new UnreadableImage(err instanceof Error ? err.message : "not an image");
  }
  try {
    if (bitmap.width * bitmap.height > MAX_INPUT_PIXELS) throw new UnreadableImage("too many pixels");
    let shown = await draw(bitmap, DISPLAY_EDGE, QUALITIES[0]!);
    for (const quality of QUALITIES.slice(1)) {
      if (shown.blob.size <= DISPLAY_MAX_BYTES) break;
      shown = await draw(bitmap, DISPLAY_EDGE, quality);
    }
    if (shown.blob.size > DISPLAY_MAX_BYTES) shown = await draw(bitmap, 1600, QUALITIES.at(-1)!);
    const thumb = await draw(bitmap, THUMB_EDGE, 0.7);
    const display = new Uint8Array(await shown.blob.arrayBuffer());
    return {
      display, thumb: new Uint8Array(await thumb.blob.arrayBuffer()), type: shown.blob.type,
      width: shown.width, height: shown.height, sha256: hex(await crypto.subtle.digest("SHA-256", display)),
    };
  } finally {
    bitmap.close();
  }
};
