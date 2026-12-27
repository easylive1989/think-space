import { flushSync } from "react-dom";

/**
 * How one page turns into the next (docs/adr/0115-page-transitions.md), with the browser's own view transitions: the old
 * page's picture under the new page. styles.css says what moves, by `data-motion` on <html>.
 *   area: beside the one before (another area, another part of 設定): the paper changes, the shell stays
 *   into: one deeper (a board of the shelf, an article of the inbox)
 *   back: out of it again
 *   none: the same page with another address, or in its place
 */
export type Motion = "none" | "area" | "into" | "back";

/** what a page is one of, when it is one of a list: the list's address (any inbox list, for an article of it) */
function listOf(path: string): string | null {
  if (path.startsWith("/s/")) return "/spaces";
  if (path.startsWith("/books/")) return "/books";
  if (path.startsWith("/inbox/read/")) return "/inbox";
  return null;
}
const isList = (list: string, path: string) => path === list || (list === "/inbox" && path.startsWith("/inbox/") && !listOf(path));

/** from a board, a book or an article of the inbox to the list it is in (the ribbon's 白板 on a board): that is going back too */
export const leadsUp = (from: string, to: string): boolean => {
  const list = listOf(from);
  return list !== null && isList(list, to);
};

/** `narrow`: a phone, where 設定's list and its parts are one page after another */
export function motionOf(from: string, to: string, narrow = false): Motion {
  if (from === to) return "none";
  // 文件 keeps the article read until the next is there (reader/ReaderPage)
  const doc = (p: string) => p === "/read" || p.startsWith("/read/");
  if (doc(from) && doc(to)) return "none";
  if (leadsUp(from, to)) return "back";
  if (leadsUp(to, from)) return "into";
  if (narrow && to === "/settings" && from.startsWith("/settings/")) return "back";
  if (narrow && from === "/settings" && to.startsWith("/settings/")) return "into";
  return "area";
}

type Transition = { finished: Promise<void>; ready: Promise<void>; skipTransition(): void };
type WithTransitions = Document & { startViewTransition?: (update: () => void) => Transition };

const matches = (query: string) => typeof matchMedia === "function" && matchMedia(query).matches;
export const isNarrow = () => matches("(max-width: 799.98px), (max-height: 479.98px)");
/** whether anything moves: the browser can, the page is seen, and the owner has not asked for less */
export const moves = () => !!(document as WithTransitions).startViewTransition && document.visibilityState !== "hidden" && !matches("(prefers-reduced-motion: reduce)");

let running: Transition | null = null;

/** draws `update` (all of it at once) as this motion; where nothing moves, simply draws it */
export function change(motion: Motion, update: () => void): void {
  if (motion === "none" || !moves()) { update(); return; }
  const root = document.documentElement;
  root.dataset.motion = motion;
  const mine = (document as WithTransitions).startViewTransition!(() => flushSync(update));
  running = mine;
  // (skipped, or another began: what it was to show is shown all the same)
  mine.ready.catch(() => {});
  void mine.finished.catch(() => {}).then(() => {
    if (running !== mine) return;
    running = null;
    delete root.dataset.motion;
  });
}

/** the owner is quicker than any of it: a press or a key ends what is moving, and does what it does */
export function skipWhenTouched(): () => void {
  const skip = () => running?.skipTransition();
  window.addEventListener("pointerdown", skip, true);
  window.addEventListener("keydown", skip, true);
  return () => {
    window.removeEventListener("pointerdown", skip, true);
    window.removeEventListener("keydown", skip, true);
  };
}
