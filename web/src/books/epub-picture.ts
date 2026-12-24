/** a picture in an EPUB's page, as it is shown large: where it is (the blob: URL foliate-js gave it), its words */
export interface BookPicture {
  src: string;
  /** what the book says the picture is (its alt, or an SVG's title) */
  alt: string;
  /** the caption of the figure it is in */
  caption: string;
}

const XLINK = "http://www.w3.org/1999/xlink";
const oneLine = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/**
 * The picture a click in a chapter landed on: an <img>, or an <image> in an SVG (how many books put their figures in).
 * None when the click was beside a picture, or on one that is a link (the link is followed, as before).
 */
export function pictureAt(target: EventTarget | null): BookPicture | null {
  const el = (target as Element | null)?.closest?.("img, image");
  if (!el || el.closest("a[href]")) return null;
  const src = el.localName === "img"
    ? (el as HTMLImageElement).currentSrc || (el as HTMLImageElement).src
    : el.getAttribute("href") ?? el.getAttributeNS(XLINK, "href") ?? "";
  if (!src) return null;
  const caption = oneLine(el.closest("figure")?.querySelector("figcaption")?.textContent);
  const alt = oneLine(el.localName === "img" ? el.getAttribute("alt") : el.closest("svg")?.querySelector("title")?.textContent);
  return { src, alt, caption };
}

/** the style that shows a picture can be opened: a magnifier over it (not over a picture that is a link) */
export const PICTURE_CSS = "img:not(a img), svg image:not(a image) { cursor: zoom-in; }";
