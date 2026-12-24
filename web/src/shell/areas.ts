import type { FeedListItem } from "@think/shared";

/** the parts of the site the ribbon leads to */
export type Area = "spaces" | "cards" | "read" | "inbox" | "books" | "proposals";

/** the area a page is in; null for pages in none (signing in) */
export function areaOf(path: string): Area | null {
  if (path === "/spaces" || path.startsWith("/s/")) return "spaces";
  if (path === "/read" || path.startsWith("/read/")) return "read";
  if (path === "/inbox" || path.startsWith("/inbox/")) return "inbox";
  if (path === "/books" || path.startsWith("/books/")) return "books";
  if (path === "/cards") return "cards";
  if (path === "/proposals") return "proposals";
  return null;
}

/**
 * The owner's way around the site: the ribbon on every page but signing in (shown on a wide screen), and on a phone
 * the tab bar, except on a canvas and in an open book, which keep the whole screen. A visitor is sent one canvas and
 * has neither.
 */
export function shellOf(owner: boolean, path: string): { ribbon: boolean; tabs: boolean } {
  // logging in, allowing the Claude connector, the privacy policy and the open source licenses are pages of their own
  const ribbon = owner && path !== "/login" && path !== "/privacy" && path !== "/licenses" && !path.startsWith("/oauth/");
  // an article read in the inbox has its own bar of actions at the foot of a phone's screen
  return { ribbon, tabs: ribbon && !path.startsWith("/s/") && !path.startsWith("/inbox/read/")
    && (!path.startsWith("/books/") || path.startsWith("/books/listed/")) };
}

/**
 * Whether the page is on the paper: white, with the shell's gray above it and around its round top-left corner
 * (styles.css's .on-paper). A canvas and an open book keep the whole window; the reading area draws its own, since it
 * scrolls inside itself.
 */
export function onPaper(owner: boolean, path: string): boolean {
  const { ribbon, tabs } = shellOf(owner, path);
  // an article read in the inbox draws its own, as the reading area does
  return ribbon && tabs && path !== "/read" && !path.startsWith("/read/");
}

/** how many inbox entries wait, over every subscription */
export const totalUnread = (feeds: Pick<FeedListItem, "unread">[]) => feeds.reduce((n, f) => n + f.unread, 0);

