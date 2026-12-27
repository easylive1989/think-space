import { useLayoutEffect, type RefObject } from "react";

/** none of it for one who asked for less motion, nor in a browser (or a test) without it */
export const canMove = (): boolean =>
  typeof matchMedia === "function" && !matchMedia("(prefers-reduced-motion: reduce)").matches && typeof Element.prototype.animate === "function";

/** a length of time or a curve of styles.css's :root */
export const token = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const motionMs = (name: "--motion-exit" | "--motion-overlay-out" | "--motion-overlay" | "--motion-move" | "--motion-enter"): number => {
  const v = token(name);
  return v.endsWith("ms") ? parseFloat(v) : parseFloat(v) * 1000 || 0;
};

const marked = new WeakMap<Element, Element>();

/**
 * The mark of the one chosen in a list (the ribbon's gray, a tab's line) goes from where it was to where it is. It is the
 * `pseudo` of the chosen one, there already: only how it came is drawn.
 */
export function useSlidingMark(box: RefObject<HTMLElement | null>, chosen: string, pseudo: "::before" | "::after" = "::before"): void {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const now = el.querySelector(chosen);
    const was = marked.get(el);
    if (now === was) return;
    if (now) marked.set(el, now);
    // none was chosen, or it is gone (another list): it is simply there
    if (!now || !was?.isConnected || !canMove()) return;
    const from = was.getBoundingClientRect();
    const to = now.getBoundingClientRect();
    if (!from.width || !to.width) return;
    const start = pseudo === "::before"
      ? { inset: `${from.top - to.top}px ${to.right - from.right}px ${to.bottom - from.bottom}px ${from.left - to.left}px` }
      : { left: `${from.left - to.left}px`, right: `${to.right - from.right}px` };
    now.animate([start, pseudo === "::before" ? { inset: "0" } : { left: "0", right: "0" }],
      { pseudoElement: pseudo, duration: motionMs("--motion-move"), easing: token("--ease-move") || "ease" });
  });
}
