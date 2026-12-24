import type { BookPicture } from "../books/epub-picture";

const oneLine = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/**
 * The picture a click in an article (read, not edited) landed on, to open large as a book's picture is
 * (books/PictureZoom). None beside a picture, or on one that is a link (the link is followed, as before), or one in a
 * button (a whiteboard's preview, which opens the whiteboard).
 */
export function articlePictureAt(target: EventTarget | null): BookPicture | null {
  const el = (target as Element | null)?.closest?.("img");
  if (!el || el.closest("a[href], button")) return null;
  const img = el as HTMLImageElement;
  const src = img.currentSrc || img.src;
  if (!src) return null;
  return { src, alt: oneLine(img.getAttribute("alt")), caption: oneLine(img.closest("figure")?.querySelector("figcaption")?.textContent) };
}
