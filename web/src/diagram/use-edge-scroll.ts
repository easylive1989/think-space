import { useRef, type RefObject } from "react";

/** how near the view's edge a drag scrolls it */
const EDGE_SCROLL = 40;

/** a drag held near the edge of the view scrolls it, faster nearer the edge, `move` told at each step where the pointer is */
export function useEdgeScroll(viewport: RefObject<HTMLElement | null>) {
  const scroll = useRef<{ frame: number; dx: number; dy: number; x: number; y: number } | null>(null);
  const stop = () => {
    if (scroll.current) cancelAnimationFrame(scroll.current.frame);
    scroll.current = null;
  };
  const at = (x: number, y: number, move: (x: number, y: number) => void) => {
    const el = viewport.current!;
    const r = el.getBoundingClientRect();
    const speed = (d: number) => (d < EDGE_SCROLL ? Math.ceil((EDGE_SCROLL - d) / 4) : 0);
    const dx = speed(x - r.left) ? -speed(x - r.left) : speed(r.right - x);
    const dy = speed(y - r.top) ? -speed(y - r.top) : speed(r.bottom - y);
    if (!dx && !dy) { stop(); return; }
    const was = scroll.current;
    if (was) { Object.assign(was, { dx, dy, x, y }); return; }
    const step = () => {
      const s = scroll.current;
      if (!s) return;
      el.scrollLeft += s.dx;
      el.scrollTop += s.dy;
      move(s.x, s.y);
      s.frame = requestAnimationFrame(step);
    };
    scroll.current = { frame: requestAnimationFrame(step), dx, dy, x, y };
  };
  return { at, stop };
}
