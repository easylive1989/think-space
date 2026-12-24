import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from "react";
import type { Box } from "./use-viewport";

/**
 * The pointer of a diagram whose boxes are linked by dragging their ＋ (a loop diagram): a
 * mouse selects (Shift, ⌘ or Ctrl to add or take away) and drags the background to move the diagram; a finger or a
 * pen selects with a tap, so it still scrolls the diagram when it moves; a click on ＋ adds the next box, a mouse
 * dragging it onto another box links the two (the view scrolling by itself near its edges); a double click opens a
 * box to be typed in.
 */

/** how far a mouse moves before a press becomes a drag */
const DRAG_START = 4;
const EDGE_SCROLL = 40;

type Item = { node?: string; link?: string; loop?: string };

export interface LinkPointerOptions {
  viewport: RefObject<HTMLDivElement | null>;
  toMap(clientX: number, clientY: number): { x: number; y: number };
  /** the boxes a ＋ can be dragged onto, as laid out now */
  boxes(): Iterable<Box & { id: string }>;
  /** the ＋'s class name, its `data-from` the box it belongs to */
  plus: string;
  editable: boolean;
  /** something is being typed in: the pointer leaves the diagram alone */
  busy: boolean;
  selected: readonly string[];
  connecting: { from: string } | null;
  onSelect(ids: string[]): void;
  onConnect(from: string, to: string): void;
  onConnectCancel(): void;
  /** ＋ clicked */
  onPlus(id: string): void;
  onMention(id: string): void;
  onEdit(id: string): void;
  /** a double click on a link opens it too */
  editLinks: boolean;
  /** a loop diagram's marks: a click lights one, or puts the light out */
  marks?: { lit: string | null; onLight(key: string | null): void };
}

export function useLinkPointer(o: LinkPointerOptions) {
  type Press =
    | { kind: "pan"; pointerId: number; x: number; y: number; left: number; top: number; moved: boolean; mark?: string }
    | { kind: "plus"; pointerId: number; from: string; x: number; y: number; moved: boolean };
  const press = useRef<Press | null>(null);
  const lastPointer = useRef<string>("mouse");
  const [panning, setPanning] = useState(false);
  const [linking, setLinking] = useState<{ from: string; x: number; y: number; over: string | null } | null>(null);
  const edgeScroll = useRef<{ frame: number; dx: number; dy: number; x: number; y: number } | null>(null);
  const { viewport, editable, connecting, marks } = o;

  /** the box under a point of the screen */
  const boxAt = (clientX: number, clientY: number) => {
    const p = o.toMap(clientX, clientY);
    for (const n of o.boxes()) if (p.x >= n.x && p.x <= n.x + n.w && p.y >= n.y && p.y <= n.y + n.h) return n.id;
    return null;
  };
  const linkTo = (clientX: number, clientY: number, from: string) => {
    const p = o.toMap(clientX, clientY);
    const over = boxAt(clientX, clientY);
    setLinking({ from, x: p.x, y: p.y, over: over === from ? null : over });
  };
  const stopEdgeScroll = () => {
    if (edgeScroll.current) cancelAnimationFrame(edgeScroll.current.frame);
    edgeScroll.current = null;
  };
  const edgeScrollFor = (clientX: number, clientY: number, from: string) => {
    const el = viewport.current!;
    const r = el.getBoundingClientRect();
    const speed = (d: number) => (d < EDGE_SCROLL ? Math.ceil((EDGE_SCROLL - d) / 4) : 0);
    const dx = speed(clientX - r.left) ? -speed(clientX - r.left) : speed(r.right - clientX);
    const dy = speed(clientY - r.top) ? -speed(clientY - r.top) : speed(r.bottom - clientY);
    if (!dx && !dy) { stopEdgeScroll(); return; }
    const was = edgeScroll.current;
    if (was) { Object.assign(was, { dx, dy, x: clientX, y: clientY }); return; }
    const step = () => {
      const s = edgeScroll.current;
      if (!s) return;
      el.scrollLeft += s.dx;
      el.scrollTop += s.dy;
      linkTo(s.x, s.y, from);
      s.frame = requestAnimationFrame(step);
    };
    edgeScroll.current = { frame: requestAnimationFrame(step), dx, dy, x: clientX, y: clientY };
  };
  const endPress = () => {
    press.current = null;
    stopEdgeScroll();
    setPanning(false);
    setLinking(null);
  };

  const itemOf = (target: HTMLElement) =>
    target.closest<HTMLElement | SVGElement>("[data-node], [data-link], [data-loop]")?.dataset as Item | undefined;
  const toggleMark = (key: string) => marks!.onLight(marks!.lit === key ? null : key);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    lastPointer.current = e.pointerType;
    if (e.button !== 0 || o.busy) return;
    const target = e.target as HTMLElement;
    const el = viewport.current!;
    const plus = target.closest<HTMLElement>(`.${o.plus}`);
    if (plus && editable) {
      // a click adds the next box; a mouse dragging it onto a box links to that box
      e.preventDefault();
      press.current = { kind: "plus", pointerId: e.pointerId, from: plus.dataset.from!, x: e.clientX, y: e.clientY, moved: false };
      el.setPointerCapture(e.pointerId);
      return;
    }
    if (target.closest("a.mention, button, input")) return;
    const item = itemOf(target);
    if (!item || item.loop) {
      // the background (or a loop's mark: lit on a click): a mouse moves the diagram; a finger scrolls by itself
      if (e.pointerType !== "mouse") return;
      press.current = { kind: "pan", pointerId: e.pointerId, x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false, mark: item?.loop };
      el.setPointerCapture(e.pointerId);
      return;
    }
    if (!editable || e.pointerType !== "mouse") return;
    const id = (item.node ?? item.link)!;
    if (connecting) {
      if (item.node) o.onConnect(connecting.from, item.node);
      return;
    }
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      o.onSelect(o.selected.includes(id) ? o.selected.filter((s) => s !== id) : [...o.selected, id]);
      return;
    }
    o.onSelect([id]);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || p.pointerId !== e.pointerId) return;
    const el = viewport.current!;
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_START) return;
    if (p.kind === "pan") {
      if (!p.moved) { p.moved = true; setPanning(true); }
      el.scrollLeft = p.left - (e.clientX - p.x);
      el.scrollTop = p.top - (e.clientY - p.y);
      return;
    }
    if (e.pointerType !== "mouse") return;
    p.moved = true;
    linkTo(e.clientX, e.clientY, p.from);
    edgeScrollFor(e.clientX, e.clientY, p.from);
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || p.pointerId !== e.pointerId) return;
    if (p.kind === "pan") {
      if (!p.moved) {
        // the mark pressed (the pointer captured, the release's target is the viewport)
        const mark = marks && p.mark;
        if (mark) toggleMark(mark);
        else if (editable) {
          if (connecting) o.onConnectCancel();
          else o.onSelect([]);
        }
        if (!mark && marks?.lit) marks.onLight(null);
      }
    } else if (!p.moved) {
      o.onPlus(p.from);
    } else {
      const over = boxAt(e.clientX, e.clientY);
      if (over && over !== p.from) o.onConnect(p.from, over);
    }
    endPress();
  };

  // a finger (or a pen) selects with a tap, so it still scrolls the diagram when it moves
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const mention = target.closest<HTMLElement>("a.mention");
    if (mention?.dataset.mention) { o.onMention(mention.dataset.mention); return; }
    if (lastPointer.current === "mouse" || o.busy) return;
    if (target.closest("button, input")) return;
    const item = itemOf(target);
    if (marks) {
      if (item?.loop) { toggleMark(item.loop); return; }
      if (!item && marks.lit) marks.onLight(null);
    }
    if (!editable) return;
    if (connecting) {
      if (item?.node) o.onConnect(connecting.from, item.node);
      else if (!item) o.onConnectCancel();
      return;
    }
    o.onSelect(item ? [(item.node ?? item.link)!] : []);
  };
  const onDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (!editable || connecting || target.closest("a.mention, button, input")) return;
    const item = itemOf(target);
    const id = item?.node ?? (o.editLinks ? item?.link : undefined);
    if (id) o.onEdit(id);
  };

  /** while a press lasts the keys do nothing but Escape, which ends it: true when the key was taken */
  const pressKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!press.current) return false;
    if (e.key === "Escape") { e.preventDefault(); endPress(); }
    return true;
  };

  return {
    panning,
    linking,
    pressKey,
    handlers: {
      onPointerDown, onPointerMove, onPointerUp, onPointerCancel: endPress,
      onLostPointerCapture: () => { if (press.current) endPress(); },
      onClick, onDoubleClick,
    },
  };
}
