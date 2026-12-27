import { useEffect, useRef, type RefObject } from "react";
import { canMove, motionMs } from "../ui/sliding-mark";

/**
 * A diagram laid out again (another arrangement, a branch folded, a box added or gone) goes to its new places instead
 * of being there at once: each box slides, its lines with it (docs/adr/0119-diagrams-move.md). The page is laid out at
 * its end from the start (what is pressed, typed in or scrolled is already there); only how it is drawn lags, by a
 * `translate` on the boxes and the lines' own numbers, both from the same clock so a line never leaves its box.
 */

/** more boxes than this on the move: the drawing fades in where it is */
export const MOST = 150;

export interface SettleOptions {
  layer: RefObject<HTMLElement | null>;
  /** the view is placed: before that, nothing was seen to move from */
  ready: boolean;
  /** the diagram laid out: another object whenever it is laid out again */
  layout: unknown;
  /** what makes boxes move when it changes. A box that only measured another size (a mention's name arriving, words
   * typed) moves the others at once */
  cause: readonly unknown[];
  /** the box being typed in: while it stays the same one, nothing slides under the words */
  editing: string | null;
  boxes: ReadonlyMap<string, { x: number; y: number; parent?: string }>;
  /** the box's element, by its id */
  box: (id: string) => string;
}

interface At { x: number; y: number }
const partKey = (of: string, name: string, attr: string) => `${of} ${name} ${attr}`;
type Part = { el: SVGElement; attr: string; value: string };

const NUMBER = /-?\d*\.?\d+(?:e-?\d+)?/g;
/** an arc's two flags: on or off, nothing between */
const flags = (d: string) => (d.includes("A") ? [...d.matchAll(/A\s*\S+ \S+ \S+ ([01]) ([01])/g)].map((m) => m[1]! + m[2]!).join() : "");

/** a path (or a number) part of the way from one to the other; null when they are not drawn alike */
export function between(from: string, to: string): ((k: number) => string) | null {
  if (from.replace(NUMBER, "#") !== to.replace(NUMBER, "#") || flags(from) !== flags(to)) return null;
  const a = from.match(NUMBER)?.map(Number) ?? [];
  const b = to.match(NUMBER)?.map(Number) ?? [];
  return (k) => {
    let i = 0;
    return to.replace(NUMBER, () => { const n = i++; return String(Math.round((a[n]! + (b[n]! - a[n]!) * k) * 100) / 100); });
  };
}

/** the whole line that far away; null when its numbers are not all points */
export function shifted(d: string, dx: number, dy: number): string | null {
  if (/[^MLCQZ\d\s,.e-]/.test(d)) return null;
  let i = 0;
  return d.replace(NUMBER, (n) => String(Number(n) + (i++ % 2 ? dy : dx)));
}

/** the lines and what is written on them, each by the link (or loop) it is of */
function partsOf(layer: Element): Map<string, Part> {
  const parts = new Map<string, Part>();
  for (const of of layer.querySelectorAll<SVGElement>("svg :is([data-to], [data-link], [data-loop])")) {
    const id = of.dataset.to ?? of.dataset.link ?? of.dataset.loop;
    for (const el of of.children.length ? [...of.children] as SVGElement[] : [of]) {
      const name = el === of ? "" : el.getAttribute("class");
      for (const attr of ["d", "x", "y", "cx", "cy"]) {
        const value = el.getAttribute(attr);
        if (value !== null) parts.set(partKey(id!, name ?? "", attr), { el, attr, value });
      }
    }
  }
  return parts;
}

export function useSettle(o: SettleOptions): { settle(): void; stop(): void } {
  const last = useRef<{ layout: unknown; cause: readonly unknown[]; editing: string | null; boxes: Map<string, At>; parts: Map<string, Part> } | null>(null);
  const going = useRef<{ frame: number; boxes: Map<string, { el: HTMLElement; dx: number; dy: number }>; parts: Map<string, Part & { to: string }> } | null>(null);

  /** all of it where it belongs, now */
  const stop = () => {
    const g = going.current;
    if (!g) return;
    going.current = null;
    cancelAnimationFrame(g.frame);
    for (const { el } of g.boxes.values()) el.style.translate = "";
    // React may have drawn it anew meanwhile: only what is still as it was left here
    for (const p of g.parts.values()) if (p.el.getAttribute(p.attr) === p.value) p.el.setAttribute(p.attr, p.to);
  };
  useEffect(() => stop, []);

  /** in a layout effect, once the view is placed */
  const settle = () => {
    const layer = o.layer.current;
    const was = last.current;
    if (!layer || !o.ready || (was && was.layout === o.layout)) return;
    const g = going.current;
    stop();
    const boxes = new Map([...o.boxes].map(([id, b]) => [id, { x: b.x, y: b.y }]));
    const parts = partsOf(layer);
    last.current = { layout: o.layout, cause: o.cause, editing: o.editing, boxes, parts };
    if (!was || was.cause.every((c, i) => c === o.cause[i]) || (o.editing && o.editing === was.editing) || !canMove()) return;

    /** where it was drawn, on its way or not */
    const drawnAt = (id: string): At | undefined => {
      const p = was.boxes.get(id);
      const on = g?.boxes.get(id);
      return p && (on ? { x: p.x + on.dx, y: p.y + on.dy } : p);
    };
    const moves: { id: string; dx: number; dy: number }[] = [];
    const fresh: string[] = [];
    for (const [id, b] of o.boxes) {
      let from = drawnAt(id);
      if (!from) {
        fresh.push(id);
        // it comes with the box it hangs from
        const p = b.parent;
        const pWas = p ? drawnAt(p) : undefined;
        const pNow = p ? boxes.get(p) : undefined;
        if (pWas && pNow) from = { x: b.x + pWas.x - pNow.x, y: b.y + pWas.y - pNow.y };
      }
      if (from && (Math.abs(from.x - b.x) > 0.5 || Math.abs(from.y - b.y) > 0.5)) moves.push({ id, dx: from.x - b.x, dy: from.y - b.y });
    }
    if (!moves.length && !fresh.length) return;
    const duration = motionMs("--motion-move");
    if (moves.length + fresh.length > MOST) { layer.animate({ opacity: [0, 1] }, { duration, easing: "ease-out" }); return; }

    const els = new Map([...layer.children].map((el) => [el.id, el as HTMLElement]));
    const come = (el: Element | undefined) => el?.animate({ opacity: [0, 1] }, { duration, easing: "ease-out" });
    for (const id of fresh) come(els.get(o.box(id)));
    const sliding = new Map(moves.flatMap(({ id, dx, dy }) => { const el = els.get(o.box(id)); return el ? [[id, { el, dx, dy }] as [string, { el: HTMLElement; dx: number; dy: number }]] : []; }));
    const start = new Map([...sliding].map(([id, s]) => [id, { dx: s.dx, dy: s.dy }]));
    const lines = new Map<string, Part & { to: string; at: (k: number) => string }>();
    const appearing = new Set<Element>();
    // the line to a box just come goes with it
    const along = new Map(fresh.flatMap((id) => { const s = start.get(id); return s ? [[partKey(id, "", "d"), s] as const] : []; }));
    for (const [key, p] of parts) {
      let before = g?.parts.get(key)?.value ?? was.parts.get(key)?.value;
      if (before === p.value) continue;
      const s = along.get(key);
      if (before === undefined && s) { before = shifted(p.value, s.dx, s.dy) ?? undefined; appearing.add(p.el); }
      const at = before === undefined ? null : between(before, p.value);
      if (at) lines.set(key, { ...p, to: p.value, at });
      else appearing.add(p.el);
    }
    for (const el of appearing) come(el);

    const run = { frame: 0, boxes: sliding, parts: lines };
    going.current = run;
    const began = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, now - began) / duration);
      if (t >= 1) { stop(); return; }
      const k = 1 - (1 - t) ** 3;
      for (const [id, s] of sliding) {
        const from = start.get(id)!;
        s.dx = from.dx * (1 - k);
        s.dy = from.dy * (1 - k);
        s.el.style.translate = `${s.dx}px ${s.dy}px`;
      }
      for (const p of lines.values()) { p.value = p.at(k); p.el.setAttribute(p.attr, p.value); }
      run.frame = requestAnimationFrame(step);
    };
    step(began);
  };
  return { settle, stop };
}
