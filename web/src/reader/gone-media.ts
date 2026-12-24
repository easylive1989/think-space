import { useEffect, type RefObject } from "react";
import { t } from "../i18n";

/**
 * An image or video uploaded to the site, in an article's words: its id and kind, from where the page shows it
 * (`/api/files/<id>/display`, `/api/videos/<id>`); undefined for anything else (a picture of another site)
 */
export function mediaOf(el: Element): { id: string; kind: "image" | "video" } | undefined {
  if (!(el instanceof HTMLImageElement || el instanceof HTMLVideoElement)) return undefined;
  const src = el.getAttribute("src") ?? "";
  const image = /^\/api\/files\/([A-Za-z0-9_-]{1,64})\/(?:display|thumb)$/.exec(src);
  if (image) return { id: image[1]!, kind: "image" };
  const video = /^\/api\/videos\/([A-Za-z0-9_-]{1,64})$/.exec(src);
  return video ? { id: video[1]!, kind: "video" } : undefined;
}

/** deleted for good on this page since it opened: drawn so at once (the browser may still hold a copy) */
const removed = new Set<string>();

/**
 * after 永久刪除: remembered for this page, and the browser's own copies asked again, so the 404 takes their place
 * (images are kept a year: they never change)
 */
export function forgetMedia(id: string, kind: "image" | "video") {
  removed.add(id);
  const urls = kind === "image" ? [`/api/files/${id}/display`, `/api/files/${id}/thumb`] : [`/api/videos/${id}`];
  for (const url of urls) void fetch(url, { cache: "reload", credentials: "same-origin" }).catch(() => {});
}

/** draws an image or video deleted for good as a gray box that says so (docs/superpowers/specs/2026-12-19-unused-images-design.md) */
export function markGone(root: ParentNode, id: string) {
  for (const el of root.querySelectorAll("img, video")) {
    const media = mediaOf(el);
    if (!media || media.id !== id) continue;
    const box = document.createElement("span");
    box.className = "media-gone";
    box.setAttribute("role", "img");
    box.textContent = media.kind === "image" ? t("media.imageGone") : t("media.videoGone");
    box.setAttribute("aria-label", box.textContent);
    el.replaceWith(box);
  }
}

/**
 * In words drawn from markdown (an article, an old version of it): an image or video of the site that does not load
 * and is not there (404) is drawn as 「圖片已刪除」, not as a broken picture. Another failure (offline) stays as it is
 */
export function useGoneMedia(root: RefObject<HTMLElement | null>, html: unknown) {
  // after the commit, when the refs of the elements around the caller are set too (what failed meanwhile is looked for)
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let live = true;
    const asked = new Set<string>();
    const check = (target: Element) => {
      const media = mediaOf(target);
      if (!media || asked.has(media.id)) return;
      asked.add(media.id);
      fetch(target.getAttribute("src")!, { method: "HEAD", credentials: "same-origin" }).then((res) => {
        if (live && res.status === 404) markGone(el, media.id);
      }, () => {});
    };
    const onError = (e: Event) => { if (e.target instanceof Element) check(e.target); };
    el.addEventListener("error", onError, true);
    for (const id of removed) markGone(el, id);
    // what failed before this listened
    for (const img of el.querySelectorAll("img")) if (img.complete && img.naturalWidth === 0) check(img);
    return () => { live = false; el.removeEventListener("error", onError, true); };
  }, [root, html]);
}
