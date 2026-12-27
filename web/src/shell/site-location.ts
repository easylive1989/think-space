import { useSyncExternalStore } from "react";
import { navigate as push } from "wouter/use-browser-location";
import { arriveOn, enterEntry, keepPlaces, leavePlace, nameOfEntry } from "./places";
import { change, isNarrow, motionOf, moves, skipWhenTouched } from "./transition";

/**
 * Where the site is, for wouter in place of its browser location: the page drawn follows the address through a
 * transition (shell/transition.ts), and each entry of the history remembers where it was scrolled to (shell/places.ts).
 * On back and forward the address changes first, and the page a frame later: what is drawn is asked of here.
 */
let shown = { path: "/", search: "" };
if (typeof location !== "undefined") shown = { path: location.pathname, search: location.search };
const listeners = new Set<() => void>();
const show = () => {
  if (shown.path === location.pathname && shown.search === location.search) return;
  shown = { path: location.pathname, search: location.search };
  for (const l of [...listeners]) l();
};
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** how long a page is waited for before it is gone to anyway */
export const READY_MS = 300;
/** what a page needs to be drawn whole (App.tsx): nothing when it is there already */
let prepare: (path: string) => Promise<unknown> | undefined = () => undefined;
export const setPrepare = (p: typeof prepare) => { prepare = p; };

/** only the last page asked for is gone to */
let asked = 0;
/** a page gone back to, not drawn yet */
let popping = false;

export function go(to: string, opts: { replace?: boolean; state?: unknown } = {}): void {
  const state = (opts.state ?? null) as Record<string, unknown> | null;
  if (opts.replace) {
    push(to, { replace: true, state: enterEntry(state, true) });
    arriveOn("replaced");
    show();
    return;
  }
  const mine = ++asked;
  const next = new URL(to, location.href);
  const from = shown.path;
  const motion = motionOf(from, next.pathname, isNarrow());
  const enter = () => {
    // (another was asked for in the frame between)
    if (mine !== asked) return;
    popping = false;
    leavePlace();
    push(to, { state: enterEntry(state, false) });
    arriveOn(state?.back === true ? "back" : "link", from);
    show();
  };
  const coming = motion !== "none" && moves() ? prepare(next.pathname) : undefined;
  const move = () => change(motion, enter, { from, to: next.pathname });
  if (!coming) return move();
  void soon(coming).then(() => { if (mine === asked) move(); });
}

/** done, or waited for long enough */
function soon(coming: Promise<unknown>): Promise<unknown> {
  let timer = 0;
  return Promise.race([coming.catch(() => {}), new Promise((r) => { timer = window.setTimeout(r, READY_MS); })])
    .finally(() => window.clearTimeout(timer));
}

export const useSitePath = () => useSyncExternalStore(subscribe, () => shown.path);
export const useSiteSearch = () => useSyncExternalStore(subscribe, () => shown.search);
export const useSiteLocation = Object.assign((): [string, typeof go] => [useSitePath(), go], { searchHook: useSiteSearch });

/** before anything is drawn */
export function followHistory(): () => void {
  shown = { path: location.pathname, search: location.search };
  const stopPlaces = keepPlaces();
  const stopSkipping = skipWhenTouched();
  const onPop = (e: PopStateEvent) => {
    const mine = ++asked;
    leavePlace();
    nameOfEntry();
    arriveOn("popped");
    popping = true;
    const from = shown.path;
    const to = location.pathname;
    const enter = () => { popping = false; show(); };
    // (a phone's swipe back has moved the page already)
    if ((e as { hasUAVisualTransition?: boolean }).hasUAVisualTransition) return enter();
    const motion = motionOf(from, to, isNarrow());
    const move = () => change(motion, enter, { from, to });
    const coming = motion !== "none" && moves() ? prepare(to) : undefined;
    if (!coming) return move();
    void soon(coming).then(() => { if (mine === asked) move(); });
  };
  // a page taking what it was asked for out of its address (?focus), in place
  const onReplaced = () => { if (!popping) show(); };
  window.addEventListener("popstate", onPop);
  window.addEventListener("replaceState", onReplaced);
  return () => {
    stopPlaces();
    stopSkipping();
    window.removeEventListener("popstate", onPop);
    window.removeEventListener("replaceState", onReplaced);
  };
}
