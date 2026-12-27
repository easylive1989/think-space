import { useEffect, useState, useSyncExternalStore } from "react";
import { useMedia } from "../ui/use-media";
import { change } from "./transition";

/**
 * Pressing the ribbon's item for the area already open shows or hides the page's side column (home: the groups;
 * reading area: the tree; inbox: the subscriptions), the way Obsidian's ribbon does. The page answers by claiming the
 * event, and tells the ribbon whether the column is shown (for the item's aria-expanded).
 */
export const SIDE_EVENT = "think:side";
/** from this width the side column stays beside the page; narrower (beside the ribbon) it opens over the page when asked */
const WIDE_SIDE = "(min-width: 1024px)";

/** asks the open page to show or hide its side column; false when it has none */
export function togglePageSide(): boolean {
  const asked = new Event(SIDE_EVENT, { cancelable: true });
  window.dispatchEvent(asked);
  return asked.defaultPrevented;
}

const isWide = () => window.matchMedia?.(WIDE_SIDE).matches ?? true;

/** the page's answer while it is open, told whether the screen is wide; returns its removal */
export function onSideRequest(toggle: (wide: boolean) => void): () => void {
  const on = (e: Event) => {
    e.preventDefault();
    toggle(isWide());
  };
  window.addEventListener(SIDE_EVENT, on);
  return () => window.removeEventListener(SIDE_EVENT, on);
}

/** whether the screen is wide enough for the side column beside the page, following the window */
export const useWideSide = (): boolean => useMedia(WIDE_SIDE, true);

// whether the open page's side column is shown; null when the page has none
let shown: boolean | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** the open page says whether its side column is shown, while it is open */
export function useShowsSide(isShown: boolean): void {
  useEffect(() => {
    shown = isShown;
    for (const l of listeners) l();
  }, [isShown]);
  useEffect(() => () => {
    shown = null;
    for (const l of listeners) l();
  }, []);
}

/** for the ribbon: whether the open page's side column is shown, null when it has none */
export function useSideShown(): boolean | null {
  return useSyncExternalStore(subscribe, () => shown);
}

/**
 * A page's side column: on a wide screen beside the page until hidden; on a narrower one hidden until opened, then
 * over the page until closed (Escape, a press beside it, or what it holds being used, or the window widening).
 * Opening it moves the focus into it; Escape or a press beside it gives the focus back to what opened it.
 */
export function usePageSide() {
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const wide = useWideSide();
  useShowsSide(wide ? !hidden : open);
  const toggle = (onWide = isWide()) => {
    if (onWide) { change("area", () => setHidden((h) => !h)); return; }
    setOpener(document.activeElement instanceof HTMLElement ? document.activeElement : null);
    change("drawer", () => setOpen((o) => !o));
  };
  useEffect(() => onSideRequest(toggle), []);
  useEffect(() => { if (wide) setOpen(false); }, [wide]);
  useEffect(() => {
    if (!open) return;
    const side = document.querySelector<HTMLElement>(".side-open .area-side");
    (side?.querySelector<HTMLElement>('[aria-current="true"], [aria-current="page"]') ?? side?.querySelector<HTMLElement>("a, button"))?.focus();
    // a dialog over the page closes first
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      change("drawer", () => setOpen(false));
      opener?.focus();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [open, opener]);
  return {
    hidden,
    open,
    /** what it held was used: the page has the focus from here */
    close: () => setOpen(false),
    /** a press beside it */
    dismiss: () => { change("drawer", () => setOpen(false)); opener?.focus(); },
    /** the page's own button for it, where the ribbon's item is not obvious (a narrower screen) */
    toggle: () => toggle(),
    /** for the page's root: has-side, and side-hidden or side-open */
    className: `has-side${hidden ? " side-hidden" : ""}${open ? " side-open" : ""}`,
  };
}
