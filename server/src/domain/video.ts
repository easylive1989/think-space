/** a video uploaded into an article (部落格搬家 Task 2): only kept and sent back, never parsed or converted */
export type VideoFormat = "mp4" | "webm";

/** big enough for a screen recording; videos are backed up to R2 like images and books */
export const VIDEO_MAX_BYTES = 100_000_000;

const startsWith = (data: Uint8Array, at: number, ascii: string) =>
  data.length >= at + ascii.length && [...ascii].every((ch, i) => data[at + i] === ch.charCodeAt(0));

/**
 * What the file is, from its first bytes alone: an ISO media file (MP4, and QuickTime .mov, which shares the format)
 * starts with an ftyp box, WebM with the EBML magic. Anything else is refused, so nothing else is ever sent back.
 */
export function videoFormatOf(data: Uint8Array): VideoFormat | undefined {
  if (startsWith(data, 4, "ftyp")) return "mp4";
  if (data.length >= 4 && data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3) return "webm";
  return undefined;
}

/** QuickTime goes out as MP4: Chrome refuses video/quicktime but plays the same file as video/mp4 */
export const videoType = (format: VideoFormat) => (format === "webm" ? "video/webm" : "video/mp4");
