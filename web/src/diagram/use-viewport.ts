import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { flushSync } from "react-dom";
import { keepNow, keptOf } from "../ui/kept";
import { canMove, motionMs, token } from "../ui/sliding-mark";

/**
 * What a diagram drawn as HTML boxes on one zoomed layer has in common (a mind map's, a causal loop diagram's;
 * docs/superpowers/specs/2026-11-26-loop-diagram-design.md): its boxes measured as drawn, and the view of it.
 *
 * The page around the drawing scrolls natively (wheel, trackpad, a finger; modern-web-guidance's 2d-panning): the
 * scrolled surface is as big as the drawing at this zoom plus half a screen on every side, so any of it can be brought
 * to the middle. ⌘/Ctrl + the wheel and a pinch zoom around the pointer. Box sizes are measured as drawn, before the
 * first paint, and again whenever one changes size (a mention's name arriving, the words being typed).
 */

export interface Size { w: number; h: number }
export interface Box { x: number; y: number; w: number; h: number }

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2.5;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
/** room kept around the drawing when it is fitted to the screen */
const FIT_MARGIN = 48;
/** the title row over the top of the view: what is brought into view goes below it */
const HEAD = 56;

/**
 * The boxes of a drawing, measured: each drawn with `ref(id)`, `data-id` and a `data-key` that changes whenever what
 * it shows does (only those are measured again). `measure()` in a layout effect, before the view is placed: true when
 * a size changed, and the drawing is laid out again (`tick` moves on) before the frame is painted.
 */
export function useMeasured() {
  const sizes = useRef(new Map<string, Size>());
  const measuredKey = useRef(new Map<string, string>());
  const els = useRef(new Map<string, HTMLElement>());
  const [tick, setTick] = useState(0);
  // a box whose size changes by itself (a mention's name arriving, words typed, a font loading) is laid out again
  // before that frame is painted
  const [resize] = useState(() => new ResizeObserver((entries) => {
    let changed = false;
    for (const e of entries) {
      const el = e.target as HTMLElement;
      const id = el.dataset.id;
      if (!id || !el.isConnected) continue;
      const s = { w: el.offsetWidth, h: el.offsetHeight };
      const old = sizes.current.get(id);
      if (!old || old.w !== s.w || old.h !== s.h) { sizes.current.set(id, s); changed = true; }
    }
    if (changed) flushSync(() => setTick((t) => t + 1));
  }));
  useEffect(() => () => resize.disconnect(), [resize]);
  const refs = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const ref = (id: string) => {
    let fn = refs.current.get(id);
    if (!fn) {
      fn = (el) => {
        const was = els.current.get(id);
        if (was && was !== el) resize.unobserve(was);
        if (el) { els.current.set(id, el); resize.observe(el); }
        else { els.current.delete(id); refs.current.delete(id); }
      };
      refs.current.set(id, fn);
    }
    return fn;
  };
  const measure = () => {
    let changed = false;
    for (const [id, el] of els.current) {
      const key = el.dataset.key ?? "";
      if (measuredKey.current.get(id) === key && sizes.current.has(id)) continue;
      measuredKey.current.set(id, key);
      const s = { w: el.offsetWidth, h: el.offsetHeight };
      const old = sizes.current.get(id);
      if (!old || old.w !== s.w || old.h !== s.h) { sizes.current.set(id, s); changed = true; }
    }
    if (changed) setTick((t) => t + 1);
    return changed;
  };
  const size = useCallback((id: string) => sizes.current.get(id), []);
  return { size, tick, ref, measure };
}

export interface ViewportOptions {
  /** the box around the whole drawing */
  bounds: Box;
  /** a box as drawn now (absent: not drawn, behind a fold) */
  boxOf(id: string): Box | undefined;
  /** whether it is in the drawing at all (drawn or not): one asked for that is not stops being waited for */
  has(id: string): boolean;
  /** the box selected last: brought into view, as little as it takes, whenever it changes */
  active: string | null;
  /** what is brought out from under a panel come over the drawing when nothing is selected */
  home(): string | null;
  /** how much of the view's right and bottom a panel over it covers (AI 生成's): what is brought into view or to the
   * middle, and the whole drawing fitted, go in the rest */
  cover?: { right: number; bottom: number };
  /** the box to show first (?focus=); absent: the whole drawing when it fits, else its (0, 0) in the middle (or, with
   * `opening: "corner"`, its top left corner at the screen's) */
  initialFocus?: string | null;
  opening?: "middle" | "corner";
  /** the board whose view this is: opened again, it is where it was left (for as long as the site is open) */
  remember?: string;
  onZoom(zoom: number): void;
}

export interface Viewport {
  ref: RefObject<HTMLDivElement | null>;
  /** the zoomed layer */
  layerRef: RefObject<HTMLDivElement | null>;
  zoom: number;
  /** placed once (the layer is hidden till then) */
  ready: boolean;
  /** the scrolled surface's size, and the zoomed layer's transform */
  surface: CSSProperties;
  layer: CSSProperties;
  /** the drawing's point under a point of the screen (and that point, in the view) */
  toMap(clientX: number, clientY: number): { x: number; y: number; sx: number; sy: number };
  /** the view placed for what is drawn now; in a layout effect, after `useMeasured`'s `measure()` */
  place(): void;
  /** the whole drawing on screen, never past 100% */
  fit(): void;
  /** around the middle of the screen */
  zoomBy(factor: number): void;
  /** brings a box to the middle once it is drawn (it may still be behind a fold that is opening) */
  centre(id: string): void;
  /** brings these boxes into view once drawn, as little as it takes (as many as fit, from the first) */
  reveal(ids: readonly string[]): void;
  /** quiet: no focus ring (the page taking focus as it opens, not the keyboard moving it there) */
  focus(quiet?: boolean): void;
}

/** a board's view as it was left: its zoom, and the point of the drawing in the middle */
interface LeftAt { zoom: number; x: number; y: number }

/** the layer as seen: where its (0, 0) is on the screen, and its zoom */
interface Seen { x: number; y: number; z: number }

type Geometry = { padX: number; padY: number; bx: number; by: number; z: number };

export function useViewport(o: ViewportOptions): Viewport {
  const viewport = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const [vp, setVp] = useState({ w: 0, h: 0 });
  const vpRef = useRef(vp);
  vpRef.current = vp;
  const [zoom, setZoomState] = useState(1);
  const [ready, setReady] = useState(false);
  const [, setTick] = useState(0);
  const redraw = () => setTick((t) => t + 1);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const latest = useRef(o);
  latest.current = o;

  // room around the drawing to scroll any of it to the middle (of the part a panel leaves clear, too)
  const padX = Math.max(vp.w / 2, 80) + (o.cover?.right ?? 0);
  const padY = Math.max(vp.h / 2, 80) + (o.cover?.bottom ?? 0);
  /** the view but for what a panel covers */
  const clear = { w: Math.max(80, vp.w - (o.cover?.right ?? 0)), h: Math.max(80, vp.h - (o.cover?.bottom ?? 0)) };
  const b = o.bounds;
  const geom: Geometry = { padX, padY, bx: b.x, by: b.y, z: zoom };
  const geomRef = useRef(geom);
  geomRef.current = geom;
  const prevGeom = useRef<Geometry | null>(null);
  /** where the view is scrolled to, as of the last scroll (the browser clamps it when the surface shrinks) */
  const scroll = useRef({ left: 0, top: 0 });
  /** a point of the drawing to keep at a place on the screen across the next change (zooming around the pointer) */
  const anchor = useRef<{ mx: number; my: number; sx: number; sy: number } | null>(null);
  /** a box or a point to bring to the middle once it is drawn */
  const centreReq = useRef<{ id?: string; x?: number; y?: number } | null>(o.initialFocus ? { id: o.initialFocus } : null);
  const viewKey = o.remember && `view:${o.remember}`;
  const placed = useRef(false);
  placed.current = ready;
  useLayoutEffect(() => () => {
    if (!viewKey || !placed.current) return;
    const g = geomRef.current;
    const left: LeftAt = {
      zoom: g.z, x: g.bx + (scroll.current.left + vpRef.current.w / 2 - g.padX) / g.z, y: g.by + (scroll.current.top + vpRef.current.h / 2 - g.padY) / g.z,
    };
    keepNow(viewKey, left);
  }, [viewKey]);
  /** the selected box last brought into view */
  const revealed = useRef<string | null>(null);
  /** boxes to bring into view once drawn */
  const revealReq = useRef<readonly string[] | null>(null);

  // a button, 顯示全部 or a search takes the view elsewhere: it goes there instead of being there at once (docs/adr/
  // 0119-diagrams-move.md). The view is scrolled and zoomed to its end from the start; only the layer is drawn on its
  // way. The wheel, a pinch, a finger and the arrow keys are the hand itself: nothing between them and the drawing.
  const glide = useRef(false);
  const flight = useRef<Animation | null>(null);
  const land = () => { flight.current?.cancel(); flight.current = null; };
  const seenNow = (g: Geometry): Seen => {
    if (flight.current?.playState === "running" && layerRef.current) {
      const m = new DOMMatrix(getComputedStyle(layerRef.current).transform);
      return { x: m.e - scroll.current.left, y: m.f - scroll.current.top, z: m.a };
    }
    return { x: g.padX - g.bx * g.z - scroll.current.left, y: g.padY - g.by * g.z - scroll.current.top, z: g.z };
  };
  const fly = (from: Seen, g: Geometry) => {
    land();
    const at = { x: g.padX - g.bx * g.z - scroll.current.left, y: g.padY - g.by * g.z - scroll.current.top };
    if (!canMove() || (Math.abs(from.x - at.x) < 1 && Math.abs(from.y - at.y) < 1 && from.z === g.z)) return;
    flight.current = layerRef.current?.animate(
      [{ transform: `translate(${from.x + scroll.current.left}px, ${from.y + scroll.current.top}px) scale(${from.z})` }, { transform: layerAt(g) }],
      { duration: motionMs("--motion-move"), easing: token("--ease-move") || "ease" }) ?? null;
  };

  const setZoom = useCallback((z: number) => {
    const next = clampZoom(z);
    zoomRef.current = next;
    setZoomState(next);
    latest.current.onZoom(next);
  }, []);

  const toMap = (clientX: number, clientY: number) => {
    const el = viewport.current!;
    const r = el.getBoundingClientRect();
    const g = geomRef.current;
    const sx = clientX - r.left;
    const sy = clientY - r.top;
    return { x: g.bx + (el.scrollLeft + sx - g.padX) / g.z, y: g.by + (el.scrollTop + sy - g.padY) / g.z, sx, sy };
  };

  const zoomAt = (factor: number, clientX?: number, clientY?: number) => {
    const el = viewport.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const p = toMap(clientX ?? r.left + el.clientWidth / 2, clientY ?? r.top + el.clientHeight / 2);
    const next = clampZoom(zoomRef.current * factor);
    if (next === zoomRef.current) return;
    anchor.current = { mx: p.x, my: p.y, sx: p.sx, sy: p.sy };
    setZoom(next);
  };

  // the view's size, now and whenever the window or the panels around it change it
  useLayoutEffect(() => {
    const el = viewport.current!;
    const read = () => setVp((v) => (v.w === el.clientWidth && v.h === el.clientHeight ? v : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const place = () => {
    const el = viewport.current;
    if (!el || vp.w === 0) return;
    if (!ready) {
      // the drawing opens at a zoom that shows all of it, between 50% and 100%; centred when it fits, else on (0, 0)
      const fz = fitZoom(b, vp.w, vp.h);
      const left = viewKey && !centreReq.current ? keptOf<LeftAt>(viewKey) : undefined;
      const z = left?.zoom ?? clampZoom(Math.min(1, Math.max(0.5, fz)));
      if (left) centreReq.current = { x: left.x + ((o.cover?.right ?? 0) / -2) / z, y: left.y + ((o.cover?.bottom ?? 0) / -2) / z };
      if (!centreReq.current) {
        centreReq.current = fz >= z ? { x: b.x + b.w / 2, y: b.y + b.h / 2 }
          : o.opening === "corner" ? { x: b.x + (clear.w / 2 - FIT_MARGIN) / z, y: b.y + (clear.h / 2 - FIT_MARGIN - HEAD) / z }
          : { x: 0, y: 0 };
      }
      prevGeom.current = null;
      setZoom(z);
      setReady(true);
      return;
    }
    const p = prevGeom.current;
    const from = p && (glide.current || flight.current) ? seenNow(p) : null;
    let target: { left: number; top: number } | null = null;
    const req = centreReq.current;
    if (req) {
      const box = req.id ? o.boxOf(req.id) : undefined;
      const at = box ? { x: box.x + box.w / 2, y: box.y + box.h / 2 } : req.x !== undefined ? { x: req.x, y: req.y! } : null;
      if (at) {
        target = { left: padX + (at.x - b.x) * zoom - clear.w / 2, top: padY + (at.y - b.y) * zoom - clear.h / 2 };
        centreReq.current = null;
        if (req.id) revealed.current = req.id;
      } else if (req.id && !o.has(req.id)) centreReq.current = null;
    }
    if (!target && anchor.current) {
      const a = anchor.current;
      anchor.current = null;
      target = { left: padX + (a.mx - b.x) * zoom - a.sx, top: padY + (a.my - b.y) * zoom - a.sy };
    } else if (!target && p && (p.padX !== padX || p.padY !== padY || p.bx !== b.x || p.by !== b.y || p.z !== zoom)) {
      // the drawing grew or shrank: its (0, 0) stays where it was on the screen
      const sx = p.padX - p.bx * p.z - scroll.current.left;
      const sy = p.padY - p.by * p.z - scroll.current.top;
      target = { left: padX - b.x * zoom - sx, top: padY - b.y * zoom - sy };
    }
    prevGeom.current = geom;
    if (target) {
      el.scrollLeft = target.left;
      el.scrollTop = target.top;
      scroll.current = { left: el.scrollLeft, top: el.scrollTop };
    }
    // boxes asked for (what AI 生成 wrote), then a box newly selected (by the keyboard, or just added), are brought
    // into view, as little as it takes: the top left of what does not fit (the first box's side)
    const into = (box: Box) => {
      const x0 = padX + (box.x - b.x) * zoom - el.scrollLeft;
      const y0 = padY + (box.y - b.y) * zoom - el.scrollTop;
      const x1 = x0 + box.w * zoom;
      const y1 = y0 + box.h * zoom;
      const m = 40;
      const dx = x0 < m ? x0 - m : x1 > clear.w - m ? Math.min(x1 - (clear.w - m), x0 - m) : 0;
      const dy = y0 < m + HEAD ? y0 - m - HEAD : y1 > clear.h - m ? Math.min(y1 - (clear.h - m), y0 - m - HEAD) : 0;
      if (dx || dy) {
        el.scrollLeft += dx;
        el.scrollTop += dy;
        scroll.current = { left: el.scrollLeft, top: el.scrollTop };
      }
    };
    const asked = revealReq.current;
    if (asked) {
      const drawnNow = asked.flatMap((id) => o.boxOf(id) ?? []);
      if (drawnNow.length) {
        revealReq.current = null;
        const first = drawnNow[0]!;
        // the first box's side of them all when they are wider or taller than the view
        let box = boxAround(drawnNow);
        if (box.w * zoom > clear.w - 80) box = { ...box, x: first.x > box.x + box.w / 2 ? box.x + box.w - (clear.w - 80) / zoom : box.x, w: (clear.w - 80) / zoom };
        if (box.h * zoom > clear.h - 80 - HEAD) box = { ...box, y: first.y, h: (clear.h - 80 - HEAD) / zoom };
        into(box);
      } else if (!asked.some((id) => o.has(id))) revealReq.current = null;
    }
    const active = o.active;
    if (active !== revealed.current) {
      const n = active ? o.boxOf(active) : undefined;
      if (active === null) revealed.current = null;
      if (n) {
        revealed.current = active;
        into(n);
      }
    }
    if (glide.current && !centreReq.current && !revealReq.current) {
      glide.current = false;
      if (from) fly(from, geom);
    } else if (p && (p.padX !== padX || p.padY !== padY || p.bx !== b.x || p.by !== b.y || p.z !== zoom)) land();
  };

  // a panel come over the drawing (AI 生成's): the selected box, or else the home one, is brought out from under it
  const coverKey = `${o.cover?.right ?? 0}:${o.cover?.bottom ?? 0}`;
  const lastCover = useRef(coverKey);
  useEffect(() => {
    if (lastCover.current === coverKey) return;
    lastCover.current = coverKey;
    const c = latest.current.cover;
    if (!c || (!c.right && !c.bottom)) return;
    const id = latest.current.active ?? latest.current.home();
    if (!id) return;
    revealReq.current = [id];
    glide.current = true;
    redraw();
  }, [coverKey]);

  // ⌘/Ctrl + the wheel (and a trackpad's pinch, which the browser sends as one) zooms; the rest scrolls natively
  useEffect(() => {
    const el = viewport.current!;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      glide.current = false;
      const dy = e.deltaMode === 1 ? e.deltaY * 20 : e.deltaY;
      zoomAt(Math.exp(-dy * 0.01), e.clientX, e.clientY);
    };
    // two fingers zoom (and move the drawing with them); one finger scrolls natively
    let pinch: { dist: number; zoom: number; mx: number; my: number } | null = null;
    const two = (e: TouchEvent) => {
      const [a, c] = [e.touches[0]!, e.touches[1]!];
      return { dist: Math.hypot(a.clientX - c.clientX, a.clientY - c.clientY), x: (a.clientX + c.clientX) / 2, y: (a.clientY + c.clientY) / 2 };
    };
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      glide.current = false;
      land();
      const t = two(e);
      const p = toMap(t.x, t.y);
      pinch = { dist: t.dist || 1, zoom: zoomRef.current, mx: p.x, my: p.y };
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !pinch) return;
      e.preventDefault();
      const t = two(e);
      const r = el.getBoundingClientRect();
      anchor.current = { mx: pinch.mx, my: pinch.my, sx: t.x - r.left, sy: t.y - r.top };
      const next = clampZoom(pinch.zoom * (t.dist / pinch.dist));
      if (next !== zoomRef.current) setZoom(next);
      else redraw();
    };
    const onTouchEnd = (e: TouchEvent) => { if (e.touches.length < 2) pinch = null; };
    const onScroll = () => { scroll.current = { left: el.scrollLeft, top: el.scrollTop }; };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd);
    el.addEventListener("touchcancel", onTouchEnd);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
      el.removeEventListener("scroll", onScroll);
    };
  }, []);

  return {
    ref: viewport,
    layerRef,
    zoom,
    ready,
    surface: { width: b.w * zoom + 2 * padX, height: b.h * zoom + 2 * padY },
    layer: { transform: layerAt(geom), visibility: ready ? undefined : "hidden" },
    toMap,
    place,
    fit() {
      const el = viewport.current;
      if (!el) return;
      const bb = latest.current.bounds;
      const c = latest.current.cover;
      setZoom(Math.min(1, fitZoom(bb, Math.max(80, el.clientWidth - (c?.right ?? 0)), Math.max(80, el.clientHeight - (c?.bottom ?? 0)))));
      centreReq.current = { x: bb.x + bb.w / 2, y: bb.y + bb.h / 2 };
      glide.current = true;
      // the zoom may be the same: nothing would render to apply it
      redraw();
    },
    zoomBy(factor) {
      if (clampZoom(zoomRef.current * factor) !== zoomRef.current) glide.current = true;
      zoomAt(factor);
    },
    centre(id) {
      centreReq.current = { id };
      glide.current = true;
      redraw();
    },
    reveal(ids) {
      revealReq.current = ids;
      glide.current = true;
      redraw();
    },
    focus: (quiet) => viewport.current?.focus({ preventScroll: true, ...(quiet ? { focusVisible: false } : {}) } as FocusOptions),
  };
}

const layerAt = (g: Geometry) => `translate(${g.padX - g.bx * g.z}px, ${g.padY - g.by * g.z}px) scale(${g.z})`;

/** the box around these */
function boxAround(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map((n) => n.x));
  const y = Math.min(...boxes.map((n) => n.y));
  return { x, y, w: Math.max(...boxes.map((n) => n.x + n.w)) - x, h: Math.max(...boxes.map((n) => n.y + n.h)) - y };
}

/** the scale that fits a drawing this big on a screen this big, with a margin */
function fitZoom(b: { w: number; h: number }, w: number, h: number) {
  return Math.min((w - 2 * FIT_MARGIN) / Math.max(b.w, 1), (h - 2 * FIT_MARGIN - HEAD) / Math.max(b.h, 1));
}
