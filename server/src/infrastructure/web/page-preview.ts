import { DOMParser } from "linkedom";
import type { PagePreview } from "../../application/bookmark-service";

/** a <meta> of the head by its property or name (either, any case), the first with content */
function meta(doc: Document, ...keys: string[]): string {
  const metas = [...doc.querySelectorAll("meta")];
  for (const key of keys) {
    const found = metas.find((m) => (m.getAttribute("property") ?? m.getAttribute("name") ?? "").trim().toLowerCase() === key);
    const content = found?.getAttribute("content")?.trim();
    if (content) return content;
  }
  return "";
}

const words = (s: string) => s.replace(/\s+/g, " ").trim();

/** an address on the page, made whole against the page's own; http(s) alone */
function pictureAddress(src: string, page: string): string | undefined {
  if (!src) return undefined;
  try {
    const u = new URL(src, page);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What a bookmark shows of a page: its title, description and picture as it names them for sharing (Open Graph,
 * Twitter's cards), else its own <title> and description. Reads the HTML only (run in parse-worker.ts: a big page takes
 * a while), loading nothing.
 */
export function pagePreview(html: string, url: string): PagePreview {
  const doc = new DOMParser().parseFromString(html, "text/html") as unknown as Document;
  const title = words(meta(doc, "og:title", "twitter:title") || (doc.querySelector("title")?.textContent ?? ""));
  const description = words(meta(doc, "og:description", "twitter:description", "description"));
  const imageUrl = pictureAddress(meta(doc, "og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"), url);
  return imageUrl ? { title, description, imageUrl } : { title, description };
}
