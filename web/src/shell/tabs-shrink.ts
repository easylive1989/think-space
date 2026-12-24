import { useEffect, useState } from "react";

/** how far a page must move one way before the tab bar follows it, so a finger's small wobble leaves it as it is */
const STEP = 8;
/** near the top the tab bar is always whole */
const NEAR_TOP = 48;

/**
 * Whether a phone's tab bar is small after a page scrolled from `from` to `to` (2026-12-12): down it shrinks to the
 * area open, up (or back near the top) it is whole again; a move under STEP keeps it as it was.
 */
export function shrinkAfter(small: boolean, from: number, to: number): boolean {
  if (to <= NEAR_TOP) return false;
  if (to - from >= STEP) return true;
  if (from - to >= STEP) return false;
  return small;
}

/**
 * Follows whatever scrolls on the page (the window, or a column that scrolls inside itself, as the reading area's),
 * once a frame at most; whole again when `key` (the address) changes.
 */
export function useTabsShrink(key: string): [boolean, (small: boolean) => void] {
  const [small, setSmall] = useState(false);
  useEffect(() => {
    setSmall(false);
    const last = new WeakMap<object, number>();
    let frame = 0;
    let pending: { target: object; top: number } | null = null;
    const onScroll = (e: Event) => {
      const el = e.target === document ? document.scrollingElement : e.target;
      if (!(el instanceof Element)) return;
      pending = { target: el, top: el.scrollTop };
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!pending) return;
        const { target, top } = pending;
        pending = null;
        const from = last.get(target) ?? top;
        last.set(target, top);
        setSmall((was) => shrinkAfter(was, from, top));
      });
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => { document.removeEventListener("scroll", onScroll, { capture: true }); cancelAnimationFrame(frame); };
  }, [key]);
  return [small, setSmall];
}
