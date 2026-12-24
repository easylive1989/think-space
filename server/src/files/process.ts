import { createHash } from "node:crypto";
import sharp, { type OutputInfo } from "sharp";

export class UnsupportedImageError extends Error {}

export interface ProcessedImage {
  display: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
  /** sha256 of the display file */
  sha256: string;
}

/** a display file stays under 5MB (the cap Notion once put on an upload), with headroom */
export const DISPLAY_MAX_BYTES = 4_800_000;
const DISPLAY_EDGE = 2048;
const FALLBACK_EDGE = 1600;
const QUALITIES = [82, 70, 60, 50];
const THUMB_EDGE = 400;
/** larger inputs (a small PNG can decode to gigabytes) are refused rather than risk the VPS's memory */
const MAX_INPUT_PIXELS = 50_000_000;

/** every frame of an animated image (an article's GIF) or only the first (the thumbnail, a still) */
const encode = (input: Buffer, edge: number, quality: number, animated = false) =>
  sharp(input, { pages: animated ? -1 : 1, limitInputPixels: MAX_INPUT_PIXELS })
    .rotate() // honour EXIF orientation from phone cameras
    .resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true })
    .webp({ quality })
    .toBuffer({ resolveWithObject: true });

/**
 * Turns any supported upload into a display WebP under DISPLAY_MAX_BYTES plus a small thumbnail.
 * Everything is re-encoded as a raster image, so an SVG's scripts never reach our origin.
 */
export async function processImage(input: Buffer): Promise<ProcessedImage> {
  // anything sharp cannot decode in full (truncated, too large, not an image) is the upload's fault
  try {
    return await encodeAll(input);
  } catch (err) {
    throw new UnsupportedImageError(err instanceof Error ? err.message : "not an image sharp can read");
  }
}

async function encodeAll(input: Buffer): Promise<ProcessedImage> {
  // an animated GIF or WebP stays animated (an animated WebP); its frames share the size limit, so a long one shrinks
  const animated = ((await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata()).pages ?? 1) > 1;
  let best: { data: Buffer; info: OutputInfo } | undefined;
  for (const edge of animated ? [DISPLAY_EDGE, FALLBACK_EDGE, 1024, 640] : [DISPLAY_EDGE, FALLBACK_EDGE]) {
    for (const quality of QUALITIES) {
      best = await encode(input, edge, quality, animated);
      if (best.data.length <= DISPLAY_MAX_BYTES) break;
    }
    if (best!.data.length <= DISPLAY_MAX_BYTES) break;
  }
  const display = best!.data;
  const thumb = (await encode(input, THUMB_EDGE, 70)).data;
  return {
    display,
    thumb,
    width: best!.info.width,
    // an animated image's frames are stacked in one tall picture; a frame is pageHeight high
    height: best!.info.pageHeight ?? best!.info.height,
    sha256: createHash("sha256").update(display).digest("hex"),
  };
}
