/**
 * Whether a YouTube article's video is folded away, to read only its transcript: one choice on this device, for every
 * YouTube article (localStorage). It is shown until folded.
 */
const KEY = "think.reader.videoFolded";

/** too short for a video above the transcript: the video starts folded (without remembering it) */
export const SHORT_SCREEN = "(max-height: 479.98px)";

export function videoFolded(storage: Pick<Storage, "getItem"> | null): boolean {
  try {
    return storage?.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function rememberVideoFolded(storage: Pick<Storage, "setItem" | "removeItem"> | null, folded: boolean): void {
  try {
    if (folded) storage?.setItem(KEY, "1");
    else storage?.removeItem(KEY);
  } catch {
    // a private window: kept for this visit only
  }
}
