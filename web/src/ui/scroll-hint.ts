/**
 * Off the paper (a phone, a narrow window) the article's scroll bar shows only while the article scrolls
 * (styles.css: .reader-main[data-scrolling]): one listener for the whole document (scroll does not bubble, so it
 * listens as the event goes down), marking what scrolls and taking the mark away `quietMs` after its last scroll. The
 * mark is set once per run of scrolling, not per event, so scrolling restyles nothing but the bar.
 */
export function showScrollBarsWhileScrolling(doc: Document, selector: string, quietMs = 1000): () => void {
  const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();
  const onScroll = (event: Event) => {
    const el = event.target;
    if (!(el instanceof Element) || !el.matches(selector)) return;
    if (!el.hasAttribute("data-scrolling")) el.setAttribute("data-scrolling", "");
    clearTimeout(timers.get(el));
    timers.set(el, setTimeout(() => el.removeAttribute("data-scrolling"), quietMs));
  };
  doc.addEventListener("scroll", onScroll, { capture: true, passive: true });
  return () => doc.removeEventListener("scroll", onScroll, { capture: true });
}
