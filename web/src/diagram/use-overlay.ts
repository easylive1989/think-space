import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * What opens over a diagram (AI 生成's panel): in a panel beside what is read, narrower than
 * a phone's layout takes (as Excalidraw's does), it is a drawer at the bottom; and it starts under the title row and the
 * tools, however many lines the tools wrap to in it (--mind-head-bottom).
 */

/** a panel narrower than this has what opens over a diagram as a drawer at the bottom */
const PANEL_DRAWER = 730;

/** whether the page is a panel too narrow for a card at its side (and the title row's bottom, kept in --mind-head-bottom) */
export function usePanelHead(inPanel: boolean, pageEl: RefObject<HTMLElement | null>, headEl: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = pageEl.current;
    const head = headEl.current;
    if (!el) return;
    // the head's bottom is kept on a page too: a tablet's narrower page stacks the tools under the title row
    const read = () => {
      setNarrow(inPanel && el.clientWidth < PANEL_DRAWER);
      if (head) el.style.setProperty("--mind-head-bottom", `${head.offsetTop + head.offsetHeight + 8}px`);
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    if (head) ro.observe(head);
    return () => ro.disconnect();
  }, [inPanel]);
  return narrow;
}

/**
 * How much of the diagram a card over it covers (at the right; a drawer, at the bottom): what is brought into view
 * goes in the rest. `open`: whether it is there now.
 */
export function useCover(dock: RefObject<HTMLElement | null>, open: boolean, drawer: boolean) {
  const [cover, setCover] = useState<{ right: number; bottom: number } | undefined>(undefined);
  useLayoutEffect(() => {
    const d = dock.current;
    const page = d?.offsetParent as HTMLElement | null | undefined;
    if (!open || !d || !page) { setCover(undefined); return; }
    const read = () => setCover((c) => {
      const next = drawer
        ? { right: 0, bottom: Math.max(0, page.clientHeight - d.offsetTop) }
        : { right: Math.max(0, page.clientWidth - d.offsetLeft), bottom: 0 };
      return c && c.right === next.right && c.bottom === next.bottom ? c : next;
    });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(d);
    ro.observe(page);
    return () => ro.disconnect();
  }, [open, drawer]);
  return cover;
}
