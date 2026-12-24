import { useEffect, useRef, useState } from "react";

const TABBABLE = "a[href], button, input, select, textarea, [contenteditable='true'], [tabindex]:not([tabindex='-1'])";

/** what Tab may reach in a box: shown and not disabled */
function tabbables(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(TABBABLE)].filter((x) => !x.matches(":disabled") && x.getClientRects().length > 0);
}

/**
 * A dialog drawn over the page (`.modal` with aria-modal, not a native modal <dialog>): Tab goes round it, never to the
 * page behind it, and when it goes away focus returns to what had it before it opened. The opener is read while the
 * dialog first renders, before any `autoFocus` inside it takes focus.
 */
export function useModalFocus<T extends HTMLElement>() {
  const [opener] = useState(() => (typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null)));
  const box = useRef<T>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || e.defaultPrevented) return;
      const all = tabbables(el);
      if (all.length === 0) return;
      const [first, last] = [all[0]!, all[all.length - 1]!];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === el || !el.contains(at))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (at === last || !el.contains(at))) { e.preventDefault(); first.focus(); }
    };
    el.addEventListener("keydown", onKey);
    return () => {
      el.removeEventListener("keydown", onKey);
      // back where it was, unless focus already went somewhere on purpose (a page it opened, a field it made)
      const now = document.activeElement;
      if (opener?.isConnected && opener !== document.body && (!now || now === document.body || el.contains(now))) opener.focus();
    };
  }, [opener]);
  return box;
}
