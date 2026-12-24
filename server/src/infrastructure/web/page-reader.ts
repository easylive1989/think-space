import type { PageClipper, PageReader } from "../../application/page-reader";
import type { BookmarkReader } from "../../application/bookmark-service";
import { inWorker } from "./parse-worker";
import { fetchBytes, fetchPage } from "./safe-fetch";

/** a bookmark's picture: at most this big before it is made the site's own (processImage) */
const BOOKMARK_PICTURE_MAX = 10 * 1024 * 1024;

/**
 * reads pages off the internet (allowPrivate: also this machine and its network, for tests only), their article picked
 * out and written just as the web clipper does it (clip.ts), so a page saved by its address reads like a clipped one
 */
export function createWebPageReader(opts: { allowPrivate?: boolean } = {}): PageReader {
  return {
    async read(url) {
      const page = await fetchPage(url, { allowPrivate: opts.allowPrivate });
      return { url: page.url, ...(await inWorker("clipPage", [page.html, page.url])) };
    },
  };
}

/** takes pages sent from the browser apart in a worker thread, as Obsidian Web Clipper does (clip.ts); fetches nothing */
export function createWebPageClipper(): PageClipper {
  return {
    async clip({ url, html, selection }) {
      if (selection) return { title: "", markdown: await inWorker("clipSelection", [html, url]) };
      return inWorker("clipPage", [html, url]);
    },
  };
}

/**
 * reads what a bookmark shows of a page (its sharing title, description and picture) and fetches that picture,
 * guarded as saving an address is (allowPrivate: tests only)
 */
export function createWebBookmarkReader(opts: { allowPrivate?: boolean } = {}): BookmarkReader {
  return {
    async read(url) {
      const page = await fetchPage(url, { allowPrivate: opts.allowPrivate });
      return inWorker("pagePreview", [page.html, page.url]);
    },
    async picture(url) {
      const got = await fetchBytes(url, { allowPrivate: opts.allowPrivate, types: ["image/"], accept: "image/*", maxBytes: BOOKMARK_PICTURE_MAX });
      return got.bytes;
    },
  };
}
