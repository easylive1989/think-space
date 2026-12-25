import { leaveTo } from "./leave-site";

/**
 * Whether this is the site opened from an iPhone's or iPad's home screen (docs/adr/0031): no address bar and no 上一頁,
 * so another site's page opened in it takes the app's place. `standalone` is iOS's own; a tab in Safari says false.
 */
export const inHomeScreenApp = (nav: Navigator = navigator): boolean =>
  (nav as Navigator & { standalone?: boolean }).standalone === true
  && (/iPhone|iPad|iPod/.test(nav.userAgent) || nav.maxTouchPoints > 1); // an iPad says it is a Mac

/** `x-safari-https:` is there from iOS 17, and so is `URL.canParse`; before it the address would only be an error */
const safariTakesLinks = () => typeof URL.canParse === "function";

/**
 * In the home-screen app, another site's https address is handed to Safari itself: true when it was. Anything else
 * (another browser, the site's own pages, http, which has no such scheme, mailto:) is left to the caller.
 */
export function openInSafari(href: string): boolean {
  if (!inHomeScreenApp() || !safariTakesLinks()) return false;
  let url: URL;
  try { url = new URL(href, location.href); } catch { return false; }
  if (url.protocol !== "https:" || url.origin === location.origin) return false;
  // the whole app's window, also from a board embedded in an article (its frame is the site's own)
  leaveTo(`x-safari-${url.href}`, window.top ?? window);
  return true;
}

/**
 * Every link of the document that leads to another site, in the home-screen app: it opens in Safari, or, where Safari
 * cannot be handed it, in a window over the app, never in the app's place. One listener, after the page's own: a link
 * whose click the page handled (an inbox item read here) is left alone, and so is one being edited.
 */
export function sendLinksOutOfHomeScreenApp(doc: Document): () => void {
  if (!inHomeScreenApp()) return () => {};
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const link = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!link || link.isContentEditable || link.hasAttribute("download")) return;
    if (!/^https?:$/.test(link.protocol) || link.origin === location.origin) return;
    if (openInSafari(link.href)) { e.preventDefault(); return; }
    link.target = "_blank";
    link.relList.add("noopener", "noreferrer");
  };
  doc.addEventListener("click", onClick);
  return () => doc.removeEventListener("click", onClick);
}
