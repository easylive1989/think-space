/**
 * The search box, a box floating over the page (2026-12-03: no page of its own any more).
 *
 * A page with a search of its own (a canvas, whose box can add a card to it; an open book) answers the request with
 * onSearchRequest; everywhere else the site's box (shell/SiteSearch) opens.
 */
export const SEARCH_EVENT = "think:search";

/** asks the open page to show its search; false when none does */
export const openPageSearch = () => !window.dispatchEvent(new Event(SEARCH_EVENT, { cancelable: true }));

/** while mounted, `open` answers the request */
export function onSearchRequest(open: () => void): () => void {
  const listener = (e: Event) => { e.preventDefault(); open(); };
  window.addEventListener(SEARCH_EVENT, listener);
  return () => window.removeEventListener(SEARCH_EVENT, listener);
}

// what the box shows when it opens: the last search, as long as the page stays open
let query = "";
const QUERY_EVENT = "think:search-query";
export const searchQuery = () => query;
/** remembers what was typed (the box itself) */
export const keepSearchQuery = (q: string) => { query = q; };
/** puts `q` in the box, open or about to open */
function setSearchQuery(q: string) {
  query = q;
  window.dispatchEvent(new Event(QUERY_EVENT));
}
/** while mounted, `show` hears each query put in the box from outside */
export function onSearchQuery(show: (q: string) => void): () => void {
  const listener = () => show(query);
  window.addEventListener(QUERY_EVENT, listener);
  return () => window.removeEventListener(QUERY_EVENT, listener);
}

// the site's box: open or not, for whoever shows it
let siteOpen = false;
const listeners = new Set<() => void>();
const tell = () => { for (const l of listeners) l(); };
export const siteSearchOpen = () => siteOpen;
export function onSiteSearch(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const closeSiteSearch = () => { if (siteOpen) { siteOpen = false; tell(); } };
const showSiteSearch = () => { if (!siteOpen) { siteOpen = true; tell(); } };

/**
 * The ribbon's and the tab bar's 搜尋, ⌘K, a result that is a search (a highlight with nowhere to open): the page's own
 * box, else the site's; with `q`, showing that search.
 */
export function openSearch(q?: string) {
  if (q !== undefined) setSearchQuery(q);
  if (!openPageSearch()) showSiteSearch();
}

/** a search given as an address (/search?q=…, what a search result is linked to): its words, else null */
export function searchHrefQuery(href: string): string | null {
  const url = new URL(href, "http://x");
  return url.pathname === "/search" ? url.searchParams.get("q") ?? "" : null;
}

/** goes to `href`; a search opens the box instead, over the page where it was asked for */
export function followHref(href: string, navigate: (to: string) => void) {
  const q = searchHrefQuery(href);
  if (q !== null) openSearch(q);
  else navigate(href);
}
