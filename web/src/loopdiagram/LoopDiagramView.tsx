import {
  forwardRef, memo, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef,
  type CSSProperties, type KeyboardEvent, type ReactNode,
} from "react";
import type { DiagramColor, FoundLoop } from "@think/shared";
import { NodeWords } from "../diagram/NodeWords";
import { pointsBox } from "../diagram/lines";
import { useLinkPointer } from "../diagram/use-link-pointer";
import { useMeasured, useViewport, type Box, type Size } from "../diagram/use-viewport";
import { useSettle } from "../diagram/settle";
import { t } from "../i18n";
import { curvePath, layoutKey, layoutLoops, MARK_R, neighbour, placeMarks, type ArrowKey, type LoopLayout, type PlacedLoopLink, type PlacedMark } from "./layout";
import { describeDiagram, SIGN_MARKS, type LocalDiagram } from "./loop-doc";

/**
 * A causal loop diagram drawn (docs/superpowers/specs/2026-11-26-loop-diagram-design.md 5): each variable its words as
 * HTML (mentions are links) placed by `layoutLoops`, the links one SVG of curves with their signs, and each loop's
 * mark; all in one layer the zoom scales, in a page that scrolls natively (diagram/use-viewport.ts). A loop lit (from
 * its mark or the list) has the rest of the diagram faded.
 */

export interface LoopViewHandle {
  layout(): LoopLayout;
  fit(): void;
  zoomBy(factor: number): void;
  centre(id: string): void;
  reveal(ids: readonly string[]): void;
  /** quiet: no focus ring (the page taking focus as it opens) */
  focus(quiet?: boolean): void;
}

export interface LoopViewProps {
  diagram: LocalDiagram;
  loops: readonly FoundLoop[];
  /** the loops' names, and the loops whose marks are hidden, by key */
  names: ReadonlyMap<string, string>;
  hidden: ReadonlySet<string>;
  /** the loop lit, by key */
  lit: string | null;
  onLight(key: string | null): void;
  spaceId: string;
  /** the owner's diagram: variables and links are selected, typed in, linked */
  editable: boolean;
  selected: readonly string[];
  onSelect(ids: string[]): void;
  /** the variable being typed in, drawn with `editor` in place of its words */
  editing: string | null;
  editor: ReactNode;
  /** 連到…: picking the variable to link to (`target`: the one the arrow keys are on) */
  connecting: { from: string; target: string | null } | null;
  onConnectTarget(id: string): void;
  onConnect(from: string, to: string): void;
  onConnectCancel(): void;
  /** every key but the arrows, which move the selection (or the variable to link to) here */
  onKeyDown(e: KeyboardEvent<HTMLDivElement>): void;
  onEdit(id: string): void;
  /** ＋ pressed: the next variable */
  onAddNext(id: string): void;
  onMention(id: string): void;
  onZoom(zoom: number): void;
  initialFocus?: string | null;
  /** opened again, the board is where it was left (not in a panel) */
  remember?: boolean;
  cover?: { right: number; bottom: number };
}

/** room round a variable's words in its box */
const PAD_X = 8;
const PAD_Y = 4;
/** a delay's two short lines: how long, how far apart */
const DELAY_LEN = 9;
const DELAY_GAP = 3.5;

export const domId = (id: string) => `loop-${id}`;

/** the box round a link's curve (for bringing it into view) */
const linkBox = (l: PlacedLoopLink): Box => pointsBox([l.start, l.ctrl, l.end]);

/** a mark's circling arrow: most of a circle round its centre, the way the loop goes */
function markArc(m: PlacedMark): string {
  const r = MARK_R - 4;
  const a0 = -Math.PI / 3;
  const a1 = a0 + (m.clockwise ? 1 : -1) * (5 * Math.PI) / 3;
  const p = (a: number) => `${(m.x + r * Math.cos(a)).toFixed(1)} ${(m.y + r * Math.sin(a)).toFixed(1)}`;
  return `M${p(a0)}A${r} ${r} 0 1 ${m.clockwise ? 1 : 0} ${p(a1)}`;
}

export const LoopDiagramView = forwardRef<LoopViewHandle, LoopViewProps>(function LoopDiagramView(props, ref) {
  const { diagram, editable, selected, loops } = props;
  const measured = useMeasured();
  const latest = useRef(props);
  latest.current = props;

  // a variable's box: its words as drawn, with room round them; the one being typed in keeps the size it had (the
  // diagram is laid out again when the typing is done, not at each key)
  const frozen = useRef<{ id: string; size: Size | undefined } | null>(null);
  if (!props.editing) frozen.current = null;
  else if (frozen.current?.id !== props.editing) frozen.current = { id: props.editing, size: measured.size(props.editing) };
  const sizeOf = (id: string): Size | undefined => {
    const s = id === frozen.current?.id ? frozen.current.size : measured.size(id);
    return s && { w: s.w + 2 * PAD_X, h: s.h + 2 * PAD_Y };
  };
  const key = layoutKey(diagram, sizeOf);
  const layout = useMemo(() => layoutLoops(diagram, loops, sizeOf), [key]);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const names = props.names;
  const hiddenMarks = props.hidden;
  // a hidden mark takes no room: the others are not pushed away from it, nor 顯示全部 widened for it
  const marks = useMemo(() => placeMarks(layout, loops.filter((l) => !hiddenMarks.has(l.key)), (k) => names.get(k)), [layout, loops, names, hiddenMarks]);
  const bounds = useMemo(() => {
    let { x, y, w, h } = layout.bounds;
    if (!layout.nodes.size) return layout.bounds;
    let right = x + w, bottom = y + h;
    for (const m of marks.values()) {
      x = Math.min(x, m.box.x); y = Math.min(y, m.box.y);
      right = Math.max(right, m.box.x + m.box.w); bottom = Math.max(bottom, m.box.y + m.box.h);
    }
    return { x, y, w: right - x, h: bottom - y };
  }, [layout, marks]);

  const active = selected.at(-1) ?? null;
  const boxOf = (id: string): Box | undefined => {
    const n = layout.nodes.get(id);
    if (n) return n;
    const l = layout.links.get(id);
    if (l) return linkBox(l);
    return marks.get(id)?.box;
  };
  const view = useViewport({
    bounds,
    boxOf,
    has: (id) => diagram.byId.has(id) || diagram.linkById.has(id) || marks.has(id),
    active,
    home: () => layout.order[0] ?? null,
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
    layout: marks,
    cause: [diagram, hiddenMarks],
    editing: props.editing,
    boxes: layout.nodes,
    box: domId,
  });
  // measure what changed, then place the view: before the browser paints
  useLayoutEffect(() => { if (!measured.measure()) { view.place(); settle(); } });

  const pointer = useLinkPointer({
    viewport, toMap, boxes: () => layoutRef.current.nodes.values(), plus: "loop-plus", editable, busy: !!props.editing,
    selected, connecting: props.connecting, onSelect: props.onSelect, onConnect: props.onConnect, onConnectCancel: props.onConnectCancel,
    onPlus: props.onAddNext, onMention: props.onMention, onEdit: props.onEdit, editLinks: false,
    marks: { lit: props.lit, onLight: props.onLight },
  });
  const { panning, linking } = pointer;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (pointer.pressKey(e)) return;
    if (e.target !== viewport.current) return;
    if (editable && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key.startsWith("Arrow")) {
      e.preventDefault();
      const key = e.key as ArrowKey;
      const first = layout.order[0];
      if (props.connecting) {
        const at = props.connecting.target ?? props.connecting.from;
        const next = layout.nodes.has(at) ? neighbour(layout, at, key) : first;
        if (next) props.onConnectTarget(next);
        return;
      }
      const link = active ? diagram.linkById.get(active) : undefined;
      if (link) {
        // a link: back to its cause, on to its effect; Alt: round the links of its cause
        if (e.altKey) {
          const all = [...(diagram.outOf.get(link.data.from) ?? []), ...(diagram.inTo.get(link.data.from) ?? [])];
          const step = key === "ArrowUp" || key === "ArrowLeft" ? -1 : 1;
          const next = all[(all.indexOf(link) + step + all.length) % all.length];
          if (next) props.onSelect([next.id]);
          return;
        }
        props.onSelect([key === "ArrowUp" || key === "ArrowLeft" ? link.data.from : link.data.to]);
        return;
      }
      if (!active || !layout.nodes.has(active)) { if (first) props.onSelect([first]); return; }
      if (e.altKey) {
        // the variable's links, out then in: the first that way
        const all = [...(diagram.outOf.get(active) ?? []), ...(diagram.inTo.get(active) ?? [])];
        const next = key === "ArrowUp" || key === "ArrowLeft" ? all.at(-1) : all[0];
        if (next) props.onSelect([next.id]);
        return;
      }
      const next = neighbour(layout, active, key);
      if (next) props.onSelect([next]);
      return;
    }
    props.onKeyDown(e);
  };

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const said = useMemo(() => (editable ? describeDiagram(diagram) : null), [diagram, editable]);
  const lit = useMemo(() => {
    const loop = props.lit ? loops.find((l) => l.key === props.lit) : undefined;
    return loop ? { nodes: new Set(loop.nodes), links: new Set(loop.links) } : null;
  }, [props.lit, loops]);
  const markerId = useId().replace(/:/g, "");
  const linkingFrom = linking ? layout.nodes.get(linking.from) : undefined;
  const target = props.connecting?.target ?? linking?.over ?? null;

  return (
    <div ref={viewport}
      className={`loop-viewport${panning ? " panning" : ""}${linking ? " linking" : ""}${props.connecting ? " connecting" : ""}${lit ? " lit" : ""}`}
      tabIndex={0}
      {...(editable
        ? { role: "application", "aria-roledescription": t("loop.name"), "aria-label": t("loop.name"), "aria-activedescendant": active ? domId(active) : undefined }
        : { role: "region", "aria-label": t("loop.name") })}
      {...pointer.handlers} onKeyDownCapture={stop} onKeyDown={onKeyDown}>
      <div className="loop-surface" style={view.surface}>
        <div ref={view.layerRef} className="loop-layer" style={view.layer}>
          <Links layout={layout} diagram={diagram} selected={selectedSet} lit={lit?.links ?? null} markerId={markerId} said={said} />
          <Marks loops={loops} marks={marks} names={names} hidden={props.hidden} lit={props.lit} markerId={markerId} />
          {layout.order.map((id) => {
            const p = layout.nodes.get(id)!;
            const n = diagram.byId.get(id)!;
            return (
              <VarBox key={id} id={id} text={n.text} spaceId={props.spaceId} x={p.x} y={p.y} w={p.w} h={p.h} color={n.data.color}
                said={said?.get(id)} selected={selectedSet.has(id)} active={id === active} dim={!!lit && !lit.nodes.has(id)}
                editable={editable} target={target === id} editing={props.editing === id} editor={props.editing === id ? props.editor : null}
                wordsRef={measured.ref(id)} />
            );
          })}
          {linking && linkingFrom && (
            <svg className="loop-linking" aria-hidden="true" width="1" height="1">
              <path d={`M${linkingFrom.x + linkingFrom.w / 2} ${linkingFrom.y + linkingFrom.h + 14}L${linking.x} ${linking.y}`} />
            </svg>
          )}
        </div>
      </div>
    </div>
  );
});

const Links = memo(function Links({ layout, diagram, selected, lit, markerId, said }: {
  layout: LoopLayout; diagram: LocalDiagram; selected: ReadonlySet<string>; lit: ReadonlySet<string> | null; markerId: string;
  said: Map<string, string> | null;
}) {
  return (
    <svg className="loop-links" width="1" height="1" aria-hidden={said ? undefined : true}>
      <defs>
        <marker id={`${markerId}-a`} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
          <path d="M0 1L10 5L0 9z" className="loop-arrow" />
        </marker>
        <marker id={`${markerId}-s`} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
          <path d="M0 1L10 5L0 9z" className="loop-arrow selected" />
        </marker>
      </defs>
      {[...layout.links.values()].map((l) => {
        const it = diagram.linkById.get(l.id);
        if (!it) return null;
        const d = curvePath(l);
        const on = selected.has(l.id);
        const minus = it.data.sign === "-";
        const { mid } = l;
        const tx = -mid.ny, ty = mid.nx;
        const delay = it.data.delay && [-1, 1].map((s) => {
          const cx = mid.x + tx * DELAY_GAP * s, cy = mid.y + ty * DELAY_GAP * s;
          return `M${cx - mid.nx * DELAY_LEN} ${cy - mid.ny * DELAY_LEN}L${cx + mid.nx * DELAY_LEN} ${cy + mid.ny * DELAY_LEN}`;
        }).join("");
        return (
          <g key={l.id} id={domId(l.id)} data-link={l.id} data-sign={it.data.sign} data-delay={it.data.delay ? "" : undefined}
            className={`${on ? "selected" : ""}${lit && !lit.has(l.id) ? " dim" : ""}${minus ? " minus" : ""}`}
            {...(said ? { role: "group", "aria-roledescription": t("loop.link"), "aria-label": said.get(l.id) } : {})}>
            {said && <path className="loop-hit" d={d} />}
            <path className="loop-line" d={d} markerEnd={`url(#${markerId}-${on ? "s" : "a"})`} />
            {delay && <path className="loop-delay" d={delay} />}
            <text className="loop-sign" x={l.sign.x} y={l.sign.y} textAnchor="middle" dominantBaseline="central">{SIGN_MARKS[it.data.sign]}</text>
          </g>
        );
      })}
    </svg>
  );
});

const Marks = memo(function Marks({ loops, marks, names, hidden, lit, markerId }: {
  loops: readonly FoundLoop[]; marks: Map<string, PlacedMark>; names: ReadonlyMap<string, string>; hidden: ReadonlySet<string>;
  lit: string | null; markerId: string;
}) {
  return (
    <svg className="loop-marks" width="1" height="1" aria-hidden="true">
      <defs>
        <marker id={`${markerId}-m`} viewBox="0 0 10 10" refX="5" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
          <path d="M0 1L10 5L0 9z" className="loop-mark-head" />
        </marker>
      </defs>
      {loops.map((loop) => {
        const m = marks.get(loop.key);
        if (!m || hidden.has(loop.key)) return null;
        const name = names.get(loop.key);
        return (
          <g key={loop.key} data-loop={loop.key} data-label={loop.label}
            className={`loop-mark ${loop.kind === "R" ? "reinforcing" : "balancing"}${lit === loop.key ? " lit" : lit ? " dim" : ""}`}>
            <circle className="loop-mark-hit" cx={m.x} cy={m.y} r={MARK_R} />
            <path className="loop-mark-arc" d={markArc(m)} markerEnd={`url(#${markerId}-m)`} />
            <text className="loop-mark-label" x={m.x} y={m.y} textAnchor="middle" dominantBaseline="central">{loop.label}</text>
            {name && <text className="loop-mark-name" x={m.x} y={m.y + MARK_R + 12} textAnchor="middle" dominantBaseline="central">{name}</text>}
          </g>
        );
      })}
    </svg>
  );
});

const VarBox = memo(function VarBox(p: {
  id: string; text: string; spaceId: string; x: number; y: number; w: number; h: number; color?: DiagramColor; said?: string;
  selected: boolean; active: boolean; dim: boolean; editable: boolean; target: boolean; editing: boolean; editor: ReactNode;
  wordsRef(el: HTMLElement | null): void;
}) {
  const style = { left: p.x, top: p.y, width: p.w, height: p.h, ...(p.color ? { "--loop-fill": `var(--note-${p.color})` } : {}) } as CSSProperties;
  return (
    <div id={domId(p.id)} data-node={p.id}
      className={`loop-var${p.color ? " colored" : ""}${p.selected ? " selected" : ""}${p.active ? " active" : ""}${p.editing ? " editing" : ""}${p.target ? " target" : ""}${p.dim ? " dim" : ""}`}
      style={style} {...(p.said ? { role: "group", "aria-roledescription": t("loop.variable"), "aria-label": p.said } : {})}>
      <div ref={p.wordsRef} data-id={p.id} data-key={`${p.editing ? "\u0001" : ""}${p.text}`} className="loop-words">
        {p.editing ? p.editor : <NodeWords className="loop-text" text={p.text} spaceId={p.spaceId} />}
      </div>
      {p.editable && !p.editing && (
        <button type="button" className="loop-plus" data-from={p.id} tabIndex={-1} aria-label={t("loop.addNext")} title={t("loop.addNextHint")}
          onMouseDown={(e) => e.preventDefault()}>{t("diagram.plus")}</button>
      )}
    </div>
  );
});
