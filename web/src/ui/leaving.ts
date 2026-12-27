import { useCallback, type RefObject } from "react";
import { canMove, motionMs, token } from "./sliding-mark";

/** a picture of more than this is not worth its making */
const MOST = 1500;

/**
 * A picture of `el` where it was (`at`), which fades in the place it was in (`from`, or the page once that is gone too).
 * Nothing can be done with it, and nothing reads it.
 */
export function fadeAway(el: HTMLElement, at: DOMRect, from: Element | null): void {
  // it is drawn while React takes `el` out: a picture that cannot be made must not take the page with it
  try { picture(el, at, from); } catch (err) { console.error(err); }
}

function picture(el: HTMLElement, at: DOMRect, from: Element | null): void {
  if (!canMove() || el.getElementsByTagName("*").length > MOST) return;
  // a dialog closed already is not drawn any more: its place is styles.css's to say
  const modal = el instanceof HTMLDialogElement;
  if (!modal && !at.width) return;
  const ghost = el.cloneNode(true) as HTMLElement;
  for (const x of [ghost, ...ghost.querySelectorAll<HTMLElement>("*")]) {
    x.removeAttribute("id");
    x.removeAttribute("name");
    x.removeAttribute("autofocus");
    // it would load again
    if (x instanceof HTMLIFrameElement) x.removeAttribute("src");
  }
  // what was typed and how far it was scrolled are not in a copy
  const [was, now] = [el, ghost].map((x) => [x, ...x.querySelectorAll<HTMLElement>("*")]) as [HTMLElement[], HTMLElement[]];
  const scrolled = was.map((x) => x.scrollTop);
  // (a file chosen cannot be given to another input)
  was.forEach((x, i) => { if (x instanceof HTMLTextAreaElement || (x instanceof HTMLInputElement && x.type !== "file")) (now[i] as HTMLInputElement).value = x.value; });
  ghost.inert = true;
  ghost.setAttribute("aria-hidden", "true");
  ghost.dataset.leaving = "";
  delete ghost.dataset.id;
  delete ghost.dataset.grows;
  if (modal) {
    // in the top layer as it was, over another dialog too
    ghost.removeAttribute("open");
    ghost.popover = "manual";
  } else if (!el.classList.contains("modal-backdrop")) {
    Object.assign(ghost.style, { position: "fixed", inset: `${at.top}px auto auto ${at.left}px`, width: `${at.width}px`, height: `${at.height}px`, margin: "0", boxSizing: "border-box" });
  }
  requestAnimationFrame(() => {
    const box = from?.isConnected ? from : document.body;
    box.append(ghost);
    if (modal) {
      try { ghost.showPopover(); ghost.setAttribute("open", ""); } catch { ghost.remove(); return; }
    }
    scrolled.forEach((top, i) => { if (top) now[i]!.scrollTop = top; });
    const gone = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: motionMs("--motion-overlay-out"), easing: token("--ease-out") || "ease-out", fill: "forwards" });
    gone.onfinish = gone.oncancel = () => ghost.remove();
  });
}

/**
 * `ref={leaving}` on what floats over the page (a dialog, a menu, a notice): as it goes, a picture of it fades where it
 * was. The thing itself is gone at once, for the keyboard, a screen reader and whatever is pressed next.
 */
export function leaving(el: HTMLElement | null): (() => void) | undefined {
  if (!el) return;
  return () => { if (el.isConnected) fadeAway(el, el.getBoundingClientRect(), el.parentElement); };
}

/** the same for what has a ref of its own: the ref to give it */
export function useLeaving<T extends HTMLElement>(box: RefObject<T | null>): (el: T | null) => (() => void) | undefined {
  return useCallback((el: T | null) => {
    box.current = el;
    const go = leaving(el);
    return go && (() => { go(); box.current = null; });
  }, [box]);
}
