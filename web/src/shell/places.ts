import { useLayoutEffect } from "react";
import { useSearch } from "wouter";
import { navigate as push, usePathname } from "wouter/use-browser-location";
import { keepNow, keptOf } from "../ui/kept";

/**
 * Where each page was scrolled to (docs/adr/0114-back-to-where-it-was.md). The browser's back and forward, and a link that
 * leads back (‹ 收件匣, ← on a board; `state={BACK}`), put the page where it was left; any other link starts at the top.
 * The browser's own restoring is off: it runs before what is read from the server is there.
 *
 * Each entry of the browser's history has a name of its own (`place` in its state), so two visits to one page are two
 * places. The places by name outlive a reload (sessionStorage; numbers alone), those by address are kept in memory.
 */
export interface Place { page: number; main: number; side: number }

/** in a link's `state`: it leads back to a page left before */
export const BACK = { back: true } as const;

const STORED = "think.places";
/** how long what was there is waited for (read again from the server, a long list drawn) */
const WAIT_MS = 3000;

let places: Record<string, Place> = {};
let at = "";
let address = "";
/** where the page being opened is to be put, until it is drawn */
let arriving: { address: string; place: Place | null } | null = null;
let stopWaiting = () => {};

const TOP: Place = { page: 0, main: 0, side: 0 };
const newName = () => Math.random().toString(36).slice(2, 10);
const here = () => location.pathname + location.search;
const nameOf = (state: unknown) => {
  const name = (state as { place?: unknown } | null)?.place;
  return typeof name === "string" ? name : null;
};
const lastKey = (path: string) => `last:${path}`;

/** what scrolls: the window, an article inside its paper, and the side column */
const SCROLLERS = {
  page: () => document.scrollingElement,
  main: () => document.querySelector(".reader-main"),
  side: () => document.querySelector(".area-side, .reader-tree"),
};
const PARTS = Object.keys(SCROLLERS) as (keyof Place)[];

/** from a board, a book or an article of the inbox to the list it is in (the ribbon's 白板 on a board): that is going back too */
export const leadsUp = (from: string, to: string): boolean =>
  (to === "/spaces" && from.startsWith("/s/")) || (to === "/books" && from.startsWith("/books/"))
  || (/^\/inbox(?!\/read\/)/.test(to) && from.startsWith("/inbox/read/"));

/** the page as it is scrolled now, before another takes its place */
function leave() {
  // one left while still being put back is where it was to be
  const place = arriving?.place ?? (Object.fromEntries(PARTS.map((p) => [p, Math.round(SCROLLERS[p]()?.scrollTop ?? 0)])) as unknown as Place);
  places[at] = place;
  keepNow(lastKey(address.split("?")[0]!), { address, place });
}

/** the site's own links, for wouter: as its browser location, each new entry named */
export function go(to: string, opts: { replace?: boolean; state?: unknown } = {}) {
  const state = (opts.state ?? null) as Record<string, unknown> | null;
  if (opts.replace) {
    push(to, { ...opts, state: { ...state, place: at } });
    if (address !== here()) delete places[at];
    address = here();
    return;
  }
  leave();
  stopWaiting();
  const from = location.pathname;
  const next = new URL(to, location.href);
  const target = next.pathname + next.search;
  const name = newName();
  const last = state?.back || leadsUp(from, next.pathname) ? keptOf<{ address: string; place: Place }>(lastKey(next.pathname)) : undefined;
  arriving = last?.address === target ? { address: target, place: last.place }
    : next.pathname !== from ? { address: target, place: TOP } : null;
  at = name;
  address = target;
  push(to, { ...opts, state: { ...state, place: name } });
}

/** the address a page was last left at (書庫 with its category), for the link back to it */
export const backTo = (path: string) => keptOf<{ address: string }>(lastKey(path))?.address ?? path;

export const useSiteLocation = (): [string, typeof go] => [usePathname(), go];

/** from here on, before anything is drawn */
export function keepPlaces(): () => void {
  history.scrollRestoration = "manual";
  try { places = JSON.parse(sessionStorage.getItem(STORED) ?? "{}") as typeof places; } catch { places = {}; }
  const known = nameOf(history.state);
  at = known ?? newName();
  address = here();
  if (!known) history.replaceState({ ...(history.state as object | null), place: at }, "");
  arriving = places[at] ? { address, place: places[at]! } : null;
  const onPop = () => {
    leave();
    stopWaiting();
    at = nameOf(history.state) ?? newName();
    address = here();
    arriving = { address, place: places[at] ?? TOP };
  };
  const onHide = () => {
    leave();
    try { sessionStorage.setItem(STORED, JSON.stringify(places)); } catch { /* only a convenience */ }
  };
  // before wouter's own, which draws the page gone to at once
  window.addEventListener("popstate", onPop);
  window.addEventListener("pagehide", onHide);
  return () => {
    stopWaiting();
    window.removeEventListener("popstate", onPop);
    window.removeEventListener("pagehide", onHide);
  };
}

/** true once there is as much of it as there was (one still busy with the page before is not it yet) */
function put(part: keyof Place, top: number): boolean {
  const el = SCROLLERS[part]();
  if (!el || el.getAttribute("aria-busy") === "true") return top === 0;
  if (top > 0 && el.scrollHeight - el.clientHeight < top - 1) return false;
  el.scrollTop = top;
  return true;
}

const HANDS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** puts the page there before it is painted; what is not drawn yet is waited for, until the reader does anything */
function arrive(place: Place) {
  let left = PARTS.filter((part) => !put(part, place[part]));
  if (!left.length) { arriving = null; return; }
  const until = performance.now() + WAIT_MS;
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const e of HANDS) window.removeEventListener(e, stop, true);
    stopWaiting = () => {};
    arriving = null;
  };
  const again = () => {
    left = left.filter((part) => !put(part, place[part]));
    if (!left.length) return stop();
    if (performance.now() > until) {
      // less of it than there was: as far as it goes
      for (const part of left) SCROLLERS[part]()?.scrollTo(0, place[part]);
      return stop();
    }
    frame = requestAnimationFrame(again);
  };
  for (const e of HANDS) window.addEventListener(e, stop, { capture: true, passive: true });
  stopWaiting = stop;
  frame = requestAnimationFrame(again);
}

/** after the pages (their own layout effects first) */
export function Places() {
  const path = usePathname();
  const search = useSearch();
  useLayoutEffect(() => {
    if (arriving?.place && arriving.address === here()) arrive(arriving.place);
  }, [path, search]);
  return null;
}
