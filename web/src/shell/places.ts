import { useLayoutEffect } from "react";
import { useLocation, useSearch } from "wouter";
import { keepNow, keptOf } from "../ui/kept";
import { leadsUp } from "./transition";

/**
 * Where each page was scrolled to (docs/adr/0114-back-to-where-it-was.md). The browser's back and forward, and a link that
 * leads back (‹ 收件匣, ← on a board; `state={BACK}`), put the page where it was left; any other link starts at the top.
 * The browser's own restoring is off: it runs before what is read from the server is there.
 * The side column is not the page's: from one page to another beside the same one (two subscriptions, an article of the
 * inbox), it stays where it is, on every way there.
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
/** the side column beside the page left, and where it was; null when none was seen */
let besideLeft: { el: Element; top: number } | null = null;

const TOP: Place = { page: 0, main: 0, side: 0 };
const newName = () => Math.random().toString(36).slice(2, 10);
const here = () => location.pathname + location.search;
const nameOf = (state: unknown) => {
  const name = (state as { place?: unknown } | null)?.place;
  return typeof name === "string" ? name : null;
};
/** the pages with one side column: /inbox and all under it, /read, /settings */
const areaIn = (path: string) => path.split(/[/?]/)[1];
const lastKey = (path: string) => `last:${path}`;

/** what scrolls: the window, an article inside its paper, and the side column */
const SCROLLERS = {
  page: () => document.scrollingElement,
  main: () => document.querySelector(".reader-main"),
  side: () => document.querySelector(".area-side, .reader-tree"),
};
const PARTS = Object.keys(SCROLLERS) as (keyof Place)[];

/** the page as it is scrolled now, before another takes its place */
export function leavePlace() {
  // one left while still being put back is where it was to be
  const place = arriving?.place ?? (Object.fromEntries(PARTS.map((p) => [p, Math.round(SCROLLERS[p]()?.scrollTop ?? 0)])) as unknown as Place);
  places[at] = place;
  const side = SCROLLERS.side();
  besideLeft = side && side.clientHeight > 0 ? { el: side, top: place.side } : null;
  keepNow(lastKey(address.split("?")[0]!), { address, place });
}

/** the state of the entry about to be made (or changed in its place), named */
export function enterEntry(state: Record<string, unknown> | null, replace: boolean): Record<string, unknown> {
  if (!replace) at = newName();
  return { ...state, place: at };
}

/** the entry gone back or forward to */
export function nameOfEntry(): void { at = nameOf(history.state) ?? newName(); }

/**
 * The address has changed: where its page is to be put once drawn. A link (`from` another page) starts at the top, unless
 * it leads back to a page as it was left.
 */
export function arriveOn(how: "link" | "back" | "popped" | "replaced", from = ""): void {
  const before = address;
  address = here();
  if (how === "replaced") {
    if (before !== address) delete places[at];
    return;
  }
  stopWaiting();
  if (areaIn(before) !== areaIn(address)) besideLeft = null;
  if (how === "popped") { arriving = { address, place: places[at] ?? TOP }; return; }
  const last = how === "back" || leadsUp(from, location.pathname) ? keptOf<{ address: string; place: Place }>(lastKey(location.pathname)) : undefined;
  arriving = last?.address === address ? { address, place: last.place } : location.pathname !== from ? { address, place: TOP } : null;
}

/** the address a page was last left at (書庫 with its category), for the link back to it */
export const backTo = (path: string) => keptOf<{ address: string }>(lastKey(path))?.address ?? path;

/** from here on, before anything is drawn */
export function keepPlaces(): () => void {
  history.scrollRestoration = "manual";
  try { places = JSON.parse(sessionStorage.getItem(STORED) ?? "{}") as typeof places; } catch { places = {}; }
  const known = nameOf(history.state);
  at = known ?? newName();
  address = here();
  if (!known) history.replaceState({ ...(history.state as object | null), place: at }, "");
  arriving = places[at] ? { address, place: places[at]! } : null;
  const onHide = () => {
    leavePlace();
    try { sessionStorage.setItem(STORED, JSON.stringify(places)); } catch { /* only a convenience */ }
  };
  window.addEventListener("pagehide", onHide);
  return () => {
    stopWaiting();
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
function arrive(to: Place) {
  const side = besideLeft && SCROLLERS.side();
  // the same column as before is not touched (closed over a phone's page, it has no height to be put by); one drawn anew
  // is put where that was
  const parts = side && side === besideLeft?.el ? PARTS.filter((part) => part !== "side") : PARTS;
  const place = side ? { ...to, side: besideLeft!.top } : to;
  arriving = { address, place };
  let left = parts.filter((part) => !put(part, place[part]));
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
  const [path] = useLocation();
  const search = useSearch();
  useLayoutEffect(() => {
    if (arriving?.place && arriving.address === here()) arrive(arriving.place);
  }, [path, search]);
  return null;
}
