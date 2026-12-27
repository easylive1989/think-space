import {
  forwardRef, memo, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode,
} from "react";
import { MENTION_RE, type MindColor, type MindTree } from "@think/shared";
import type { LocalNode } from "./mind-doc";
import { NodeWords } from "../diagram/NodeWords";
import { useMeasured, useViewport } from "../diagram/use-viewport";
import { useSettle } from "../diagram/settle";
import { layoutMind, type Edge, type MindLayout } from "./layout";
import { neighbour, type ArrowKey } from "./navigate";
import { dropTarget, type Drop } from "./drop";
import { topmost } from "./tree-ops";
import { t } from "../i18n";

/**
 * A mind map drawn (草圖 A): each node an HTML box placed by `layoutMind`, the lines one SVG, both in one layer the
 * zoom scales. The page around it scrolls natively (wheel, trackpad, a finger; modern-web-guidance's 2d-panning):
 * the scrolled surface is as big as the map at this zoom plus half a screen on every side, so any node can be brought
 * to the middle. ⌘/Ctrl + the wheel and a pinch zoom around the pointer. Node sizes are measured as drawn, before the
 * first paint, and again whenever one changes size (a mention's name arriving, the words being typed).
 */

export interface MindViewHandle {
  layout(): MindLayout;
  /** the whole map on screen, never past 100% */
  fit(): void;
  /** around the middle of the screen */
  zoomBy(factor: number): void;
  /** brings a node to the middle once it is drawn (it may still be behind a fold that is opening) */
  centre(id: string): void;
  /** brings these nodes into view once drawn, as little as it takes (as many as fit, from the first) */
  reveal(ids: readonly string[]): void;
  /** the keyboard back on the map */
  focus(): void;
}

export interface MindViewProps {
  tree: MindTree<LocalNode>;
  spaceId: string;
  /** the owner's map: nodes are selected, typed in, dragged */
  editable: boolean;
  selected: readonly string[];
  onSelect(ids: string[]): void;
  /** the node being typed in, drawn with `editor` in place of its words */
  editing: string | null;
  editor: ReactNode;
  /** folded branches shown this time anyway */
  open: ReadonlySet<string>;
  onFold(id: string, folded: boolean): void;
  /** every key but the arrows, which move the selection here */
  onKeyDown(e: KeyboardEvent<HTMLDivElement>): void;
  onEdit(id: string): void;
  onDrop(ids: string[], drop: Drop): void;
  onMention(id: string): void;
  onZoom(zoom: number): void;
  /** the node to show first (?focus=); absent: the whole map when it fits, else its centre */
  initialFocus?: string | null;
  /** opened again, the board is where it was left (not in a panel) */
  remember?: boolean;
  /** how much of the viewport's right and bottom a panel over it covers (AI 生成's): a node brought into view or to
   * the middle, and the whole map fitted, go in the rest */
  cover?: { right: number; bottom: number };
}

/** how far a mouse moves before a press on a node becomes a drag */
const DRAG_START = 4;
const EDGE_SCROLL = 40;

const depthClass = (depth: number) => (depth === 0 ? "centre" : depth === 1 ? "main" : "branch");

export const MindMapView = forwardRef<MindViewHandle, MindViewProps>(function MindMapView(props, ref) {
  const { tree, editable, selected } = props;
  const measured = useMeasured();
  const latest = useRef(props);
  latest.current = props;

  const layout = useMemo(() => layoutMind(tree, measured.size, props.open), [tree, props.open, measured.tick, measured.size]);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const view = useViewport({
    bounds: layout.bounds,
    boxOf: (id) => layout.nodes.get(id),
    has: (id) => tree.byId.has(id),
    active: selected.at(-1) ?? null,
    home: () => tree.root.id,
    cover: props.cover,
    initialFocus: props.initialFocus,
    ...(props.remember ? { remember: props.spaceId } : {}),
    onZoom: (z) => latest.current.onZoom(z),
  });
  const viewport = view.ref;
  const { toMap } = view;

  useImperativeHandle(ref, () => ({
    layout: () => layoutRef.current,
    fit: view.fit,
    zoomBy: view.zoomBy,
    centre: view.centre,
    reveal: view.reveal,
    focus: view.focus,
  }));

  const { settle, stop } = useSettle({
    layer: view.layerRef,
    ready: view.ready,
    layout,
    cause: [tree, props.open],
    editing: props.editing,
    boxes: layout.nodes,
    box: domId,
  });
  // measure what changed, then place the view: before the browser paints
  useLayoutEffect(() => { if (!measured.measure()) { view.place(); settle(); } });

  // ---- pointer: select, drag a branch elsewhere (a mouse), drag the background to move the map (a mouse)
  type Press =
    | { kind: "node"; id: string; pointerId: number; x: number; y: number; dragging: boolean; ids: string[] }
    | { kind: "pan"; pointerId: number; x: number; y: number; left: number; top: number; moved: boolean };
  const press = useRef<Press | null>(null);
  const lastPointer = useRef<string>("mouse");
  const [drag, setDrag] = useState<{ ids: string[]; drop: Drop | null; x: number; y: number } | null>(null);
  const [panning, setPanning] = useState(false);
  const edgeScroll = useRef<{ frame: number; dx: number; dy: number; x: number; y: number } | null>(null);

  const dragTo = (clientX: number, clientY: number, ids: string[]) => {
    const p = toMap(clientX, clientY);
    const drop = dropTarget(layoutRef.current, tree, ids, p);
    setDrag({ ids, drop, x: clientX, y: clientY });
  };
  const stopEdgeScroll = () => {
    if (edgeScroll.current) cancelAnimationFrame(edgeScroll.current.frame);
    edgeScroll.current = null;
  };
  const edgeScrollFor = (clientX: number, clientY: number, ids: string[]) => {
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
      dragTo(s.x, s.y, ids);
      s.frame = requestAnimationFrame(step);
    };
    edgeScroll.current = { frame: requestAnimationFrame(step), dx, dy, x: clientX, y: clientY };
  };
  const endPress = () => {
    press.current = null;
    stopEdgeScroll();
    setDrag(null);
    setPanning(false);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    lastPointer.current = e.pointerType;
    if (e.button !== 0 || props.editing) return;
    const target = e.target as HTMLElement;
    if (target.closest("a.mention, button")) return;
    const nodeEl = target.closest<HTMLElement>(".mind-node");
    const el = viewport.current!;
    if (!nodeEl) {
      // the background: a mouse moves the map; a finger scrolls by itself
      if (e.pointerType !== "mouse") return;
      press.current = { kind: "pan", pointerId: e.pointerId, x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false };
      el.setPointerCapture(e.pointerId);
      return;
    }
    if (!editable || e.pointerType !== "mouse") return;
    const id = nodeEl.dataset.id!;
    const add = e.shiftKey || e.metaKey || e.ctrlKey;
    let ids: string[];
    if (add) {
      ids = selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id];
      props.onSelect(ids);
      return;
    }
    ids = selected.includes(id) ? [...selected.filter((s) => s !== id), id] : [id];
    if (!selected.includes(id)) props.onSelect(ids);
    if (id === tree.root.id) return;
    press.current = { kind: "node", id, pointerId: e.pointerId, x: e.clientX, y: e.clientY, dragging: false, ids };
    el.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || p.pointerId !== e.pointerId) return;
    const el = viewport.current!;
    if (p.kind === "pan") {
      if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_START) return;
      if (!p.moved) { p.moved = true; setPanning(true); }
      el.scrollLeft = p.left - (e.clientX - p.x);
      el.scrollTop = p.top - (e.clientY - p.y);
      return;
    }
    if (!p.dragging) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_START) return;
      p.dragging = true;
      p.ids = topmost(tree, p.ids.filter((id) => id !== tree.root.id));
    }
    dragTo(e.clientX, e.clientY, p.ids);
    edgeScrollFor(e.clientX, e.clientY, p.ids);
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || p.pointerId !== e.pointerId) return;
    if (p.kind === "pan") {
      if (!p.moved && editable) props.onSelect([]);
    } else if (p.dragging) {
      const drop = dropTarget(layoutRef.current, tree, p.ids, toMap(e.clientX, e.clientY));
      if (drop) props.onDrop(p.ids, drop);
    } else if (selected.length > 1 && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      props.onSelect([p.id]);
    }
    endPress();
  };

  // a finger (or a pen) selects with a tap, so it still scrolls the map when it moves
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const mention = target.closest<HTMLElement>("a.mention");
    if (mention?.dataset.mention) { props.onMention(mention.dataset.mention); return; }
    if (!editable || lastPointer.current === "mouse" || props.editing) return;
    const nodeEl = target.closest<HTMLElement>(".mind-node");
    if (nodeEl && !target.closest("button")) props.onSelect([nodeEl.dataset.id!]);
  };
  const onDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (!editable || target.closest("a.mention, button")) return;
    const nodeEl = target.closest<HTMLElement>(".mind-node");
    if (nodeEl) props.onEdit(nodeEl.dataset.id!);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (drag || press.current) {
      if (e.key === "Escape") { e.preventDefault(); endPress(); }
      return;
    }
    if (e.target !== viewport.current) return;
    if (editable && !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key.startsWith("Arrow")) {
      e.preventDefault();
      const active = selected.at(-1);
      if (!active || !layout.nodes.has(active)) { props.onSelect([tree.root.id]); return; }
      const next = neighbour(layout, active, e.key as ArrowKey);
      if (next) props.onSelect([next]);
      return;
    }
    props.onKeyDown(e);
  };

  const active = selected.at(-1) ?? null;
  const dragged = useMemo(() => new Set(drag ? drag.ids.flatMap((id) => [...under(tree, id)]) : []), [drag?.ids, tree]);
  const dropInto = drag?.drop?.kind === "child" ? drag.drop.parent : null;
  const line = drag?.drop?.kind === "between" ? drag.drop.line : null;
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  return (
    <div ref={viewport} className={`mind-viewport${panning ? " panning" : ""}${drag ? " dragging" : ""}`}
      tabIndex={0}
      {...(editable
        ? { role: "tree", "aria-label": t("mind.mapLabel"), "aria-multiselectable": true, "aria-activedescendant": active ? domId(active) : undefined }
        : { role: "region", "aria-label": t("mind.mapLabel") })}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={endPress}
      onLostPointerCapture={() => { if (press.current) endPress(); }}
      onClick={onClick} onDoubleClick={onDoubleClick} onKeyDownCapture={stop} onKeyDown={onKeyDown}>
      <div className="mind-surface" style={view.surface}>
        <div ref={view.layerRef} className="mind-layer" style={view.layer}>
          <Edges edges={layout.edges} />
          {layout.order.map((id) => {
            const p = layout.nodes.get(id)!;
            const n = tree.byId.get(id)!;
            const parent = p.parent ? layout.nodes.get(p.parent) : undefined;
            const kids = parent?.kids ?? [id];
            return (
              <NodeBox key={id} id={id} text={n.text} spaceId={props.spaceId} x={p.x} y={p.y} depth={p.depth} side={p.side}
                color={p.color} hidden={p.hidden} open={p.open} hasKids={(tree.childrenOf.get(id)?.length ?? 0) > 0}
                tempOpen={props.open.has(id)} level={p.depth + 1} setSize={kids.length} posInSet={kids.indexOf(id) + 1}
                selected={selectedSet.has(id)} active={id === active} editable={editable}
                editing={props.editing === id} editor={props.editing === id ? props.editor : null}
                dragged={dragged.has(id)} dropInto={dropInto === id} nodeRef={measured.ref(id)} onFold={props.onFold} />
            );
          })}
          {line && <div className="mind-drop-line" style={{ left: line.x, top: line.y - 1.5, width: line.w }} />}
        </div>
      </div>
      {drag && (
        <div className="mind-ghost" style={{ left: drag.x + 12, top: drag.y + 12 }} aria-hidden="true">
          {firstLine(tree.byId.get(drag.ids[0]!)?.text ?? "")}{drag.ids.length > 1 ? t("mind.moreCount", { n: drag.ids.length }) : ""}
        </div>
      )}
    </div>
  );
});

const domId = (id: string) => `mind-${id}`;
const firstLine = (text: string) => text.replace(MENTION_RE, "$2").split("\n").find((l) => l.trim())?.slice(0, 40) ?? "";

function* under(tree: MindTree<LocalNode>, id: string): Generator<string> {
  yield id;
  for (const k of tree.childrenOf.get(id) ?? []) yield* under(tree, k.id);
}

const Edges = memo(function Edges({ edges }: { edges: Edge[] }) {
  return (
    <svg className="mind-edges" aria-hidden="true" width="1" height="1">
      {edges.map((e) => (
        <path key={e.to} data-to={e.to} d={e.d} className={e.main ? "main" : undefined} style={e.color ? ({ "--mind": `var(--folder-${e.color})` } as CSSProperties) : undefined} />
      ))}
    </svg>
  );
});

const NodeBox = memo(function NodeBox(p: {
  id: string; text: string; spaceId: string; x: number; y: number; depth: number; side: 1 | -1 | 0; color?: MindColor;
  hidden?: number; open: boolean; hasKids: boolean; tempOpen: boolean; level: number; setSize: number; posInSet: number;
  selected: boolean; active: boolean; editable: boolean; editing: boolean; editor: ReactNode; dragged: boolean; dropInto: boolean;
  nodeRef(el: HTMLElement | null): void; onFold(id: string, folded: boolean): void;
}) {
  const cls = depthClass(p.depth);
  const style = {
    left: p.x, top: p.y,
    ...(p.color ? { "--mind": `var(--folder-${p.color})`, "--mind-soft": `var(--folder-${p.color}-soft)` } : {}),
  } as CSSProperties;
  const a11y = p.editable ? {
    role: "treeitem", "aria-level": p.level, "aria-setsize": p.setSize, "aria-posinset": p.posInSet,
    "aria-selected": p.selected, ...(p.hasKids ? { "aria-expanded": p.open } : {}),
  } : {};
  return (
    <div ref={p.nodeRef} id={domId(p.id)} data-id={p.id} data-key={`${cls}\u0000${p.editing ? "\u0001" : ""}${p.text}`}
      className={`mind-node ${cls}${p.side === -1 ? " left" : ""}${p.selected ? " selected" : ""}${p.active ? " active" : ""}`
        + `${p.editing ? " editing" : ""}${p.dragged ? " dragged" : ""}${p.dropInto ? " drop-into" : ""}`}
      style={style} {...a11y}>
      {p.editing ? p.editor : <NodeWords className="mind-words" text={p.text} spaceId={p.spaceId} />}
      {p.hidden !== undefined && (
        <button type="button" className="mind-badge" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} aria-label={t("mind.unfoldHidden", { n: p.hidden })} title={t("mind.unfold")}
          onClick={(e) => { e.stopPropagation(); p.onFold(p.id, false); }}>{p.hidden}</button>
      )}
      {p.editable && p.hasKids && p.open && p.depth > 0 && !p.editing && (
        <button type="button" className="mind-fold" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} aria-label={t("mind.fold")} title={p.tempOpen ? t("mind.foldBack") : t("mind.fold")}
          onClick={(e) => { e.stopPropagation(); p.onFold(p.id, true); }}>−</button>
      )}
    </div>
  );
});
