import { FILL_COLORS, STROKE_COLORS } from "./canvas-plan";
import { DraftError } from "./draft-error";
import { elementBase, newElementId } from "./elements";
import { textWidth, wrapText } from "./export-canvas";
import type { ElementInput } from "./model";
import { SHAPE_FONT_FAMILY } from "./shape-style";

/*
 * Excalidraw's own shapes, text, lines and freehand drawing, built without a canvas (think CLI, the Claude connector),
 * as the canvas draws them (docs/superpowers/specs/2026-11-19-native-elements-images-cli-mcp-design.md). Stored as
 * kind "shape"; a text element's words are its record's text, like the canvas saves them.
 */

type El = Record<string, any>;
export type ContainerShape = "rectangle" | "diamond" | "ellipse";
export const CONTAINER_SHAPES: readonly ContainerShape[] = ["rectangle", "diamond", "ellipse"];
export type StrokeName = keyof typeof STROKE_COLORS;
export type FillName = keyof typeof FILL_COLORS;
export type Arrowhead = "none" | "end" | "both";
export type Point = [number, number];

export const SHAPE_SIZE = { width: 160, height: 100 };
export const NATIVE_FONT_SIZE = 20;
export const MAX_LINE_POINTS = 1000;
export const MAX_NATIVE_TEXT = 5000;
const LINE_HEIGHT = 1.25;
/** Excalidraw's BOUND_TEXT_PADDING */
const PAD = 5;

export function strokeHex(name: string | undefined): string {
  if (name === undefined) return STROKE_COLORS.black;
  const hex = (STROKE_COLORS as Record<string, string>)[name];
  if (!hex) throw new DraftError(`不認得線的顏色「${name}」（可用：${Object.keys(STROKE_COLORS).join("、")}）`);
  return hex;
}

export function fillHex(name: string | undefined): string {
  if (name === undefined) return "transparent";
  const hex = (FILL_COLORS as Record<string, string>)[name];
  if (!hex) throw new DraftError(`不認得底色「${name}」（可用：${Object.keys(FILL_COLORS).join("、")}）`);
  return hex;
}

/** a colour as reading a space says it: its name when it is one of ours, else its code; no fill says nothing */
export function colorName(hex: unknown, as: "stroke" | "fill"): string | undefined {
  if (typeof hex !== "string" || hex === "transparent") return undefined;
  const table: Record<string, string> = as === "stroke" ? STROKE_COLORS : FILL_COLORS;
  return Object.keys(table).find((k) => table[k]!.toLowerCase() === hex.toLowerCase()) ?? hex;
}

const checkText = (text: string) => {
  if (text.length > MAX_NATIVE_TEXT) throw new DraftError(`文字最多 ${MAX_NATIVE_TEXT} 字`);
};

/** the box words take in Excalidraw's font, line by line */
function measure(text: string, fontSize: number) {
  const lines = text.split("\n");
  return { width: Math.max(0, ...lines.map((l) => textWidth(l, fontSize))), height: lines.length * fontSize * LINE_HEIGHT };
}

function textData(id: string, o: { text: string; shown: string; x: number; y: number; fontSize: number; color: string; index: string | null; containerId: string | null; frameId: string | null }) {
  const size = measure(o.shown, o.fontSize);
  const centred = o.containerId !== null;
  return {
    ...elementBase(id, "text", { x: o.x, y: o.y, ...size, index: o.index }),
    strokeColor: o.color, frameId: o.frameId,
    text: o.shown, originalText: o.text, fontSize: o.fontSize, fontFamily: SHAPE_FONT_FAMILY,
    textAlign: centred ? "center" : "left", verticalAlign: centred ? "middle" : "top",
    containerId: o.containerId, autoResize: true, lineHeight: LINE_HEIGHT,
  };
}

/** free text, its top-left at (x, y) */
export function buildText(o: { text: string; x: number; y: number; fontSize?: number; color?: string; frameId?: string | null; index: string | null }): ElementInput {
  checkText(o.text);
  const id = newElementId();
  const data = textData(id, {
    text: o.text, shown: o.text, x: o.x, y: o.y, fontSize: o.fontSize ?? NATIVE_FONT_SIZE, color: strokeHex(o.color),
    index: o.index, containerId: null, frameId: o.frameId ?? null,
  });
  return { id, kind: "shape", text: o.text, data };
}

/** free text with new words, its top-left where it was */
export function retext(el: ElementInput, text: string): ElementInput {
  checkText(text);
  const d = el.data as El;
  return { ...el, text, data: { ...d, text, originalText: text, ...measure(text, d.fontSize ?? NATIVE_FONT_SIZE) } };
}

/** the widest a container's label may be, and the tallest before the container grows (as Excalidraw works them out) */
function room(c: El): { width: number; height: number } {
  if (c.type === "arrow" || c.type === "line") {
    const p = (c.points ?? []) as Point[];
    const length = p.length > 1 ? Math.hypot(p.at(-1)![0] - p[0]![0], p.at(-1)![1] - p[0]![1]) : 0;
    return { width: Math.max(0.7 * length, 11 * (NATIVE_FONT_SIZE)), height: Infinity };
  }
  if (c.type === "ellipse") return { width: Math.round((c.width / 2) * Math.SQRT2) - PAD * 2, height: Math.round((c.height / 2) * Math.SQRT2) - PAD * 2 };
  if (c.type === "diamond") return { width: Math.round(c.width / 2) - PAD * 2, height: Math.round(c.height / 2) - PAD * 2 };
  return { width: c.width - PAD * 2, height: c.height - PAD * 2 };
}

/** where a label's middle goes: a shape's centre, an arrow's halfway point */
function middleOf(c: El): { x: number; y: number } {
  if (Array.isArray(c.points) && c.points.length > 1) {
    const p = c.points as Point[];
    if (p.length === 2) return { x: c.x + (p[0]![0] + p[1]![0]) / 2, y: c.y + (p[0]![1] + p[1]![1]) / 2 };
    const mid = p[Math.floor(p.length / 2)]!;
    return { x: c.x + mid[0], y: c.y + mid[1] };
  }
  return { x: c.x + c.width / 2, y: c.y + c.height / 2 };
}

/** the label back in the middle of its (moved, resized or redrawn) container */
export function placeLabel(container: ElementInput, label: ElementInput): ElementInput {
  const t = label.data as El;
  const m = middleOf(container.data as El);
  return { ...label, data: { ...t, x: m.x - t.width / 2, y: m.y - t.height / 2 } };
}

/**
 * Words written in a shape or on an arrow, bound to it both ways and in its middle, wrapped to fit; a shape too
 * short for them grows, as on the canvas. `label`: the one it had, kept (same id) with new words.
 */
export function labelFor(container: ElementInput, text: string, o: { index: string | null; label?: ElementInput }): { container: ElementInput; label: ElementInput } {
  checkText(text);
  const c = container.data as El;
  const fontSize = (o.label?.data as El | undefined)?.fontSize ?? NATIVE_FONT_SIZE;
  const fits = room(c);
  const shown = wrapText(text, fits.width, fontSize);
  const id = o.label?.id ?? newElementId();
  const data = textData(id, {
    text, shown, x: 0, y: 0, fontSize, color: typeof c.strokeColor === "string" ? c.strokeColor : STROKE_COLORS.black,
    index: o.label ? (o.label.data as El).index : o.index, containerId: container.id, frameId: c.frameId ?? null,
  });
  let grown = c;
  if (data.height > fits.height) {
    const need = data.height + PAD * 2;
    const height = c.type === "ellipse" ? need * Math.SQRT2 : c.type === "diamond" ? need * 2 : need;
    grown = { ...c, height: Math.ceil(height) };
  }
  const bound = ((c.boundElements ?? []) as { id: string; type: string }[]).filter((b) => b.id !== id && b.type !== "text");
  const out = { ...container, data: { ...grown, boundElements: [...bound, { id, type: "text" }] } };
  // a label is grouped, locked and turned as it was (a new one as its container is)
  const was = (o.label?.data ?? {}) as El;
  const kept = {
    groupIds: Array.isArray(was.groupIds) ? was.groupIds : Array.isArray(c.groupIds) ? c.groupIds : [],
    locked: was.locked ?? c.locked ?? false, angle: was.angle ?? 0, seed: was.seed ?? data.seed,
  };
  const label: ElementInput = { ...(o.label ?? {}), id, kind: "shape", text, data: { ...was, ...data, ...kept } };
  return { container: out, label: placeLabel(out, label) };
}

/** a rectangle, diamond or ellipse, its top-left at (x, y); with its label after it when it has one */
export function buildShape(o: {
  shape: ContainerShape; x: number; y: number; width?: number; height?: number; stroke?: string; fill?: string; label?: string;
  frameId?: string | null; index: string | null; labelIndex?: string | null;
}): ElementInput[] {
  if (!CONTAINER_SHAPES.includes(o.shape)) throw new DraftError(`不認得的圖形「${o.shape}」（可用：${CONTAINER_SHAPES.join("、")}）`);
  const id = newElementId();
  const shape: ElementInput = {
    id, kind: "shape", text: "",
    data: {
      ...elementBase(id, o.shape, { x: o.x, y: o.y, width: o.width ?? SHAPE_SIZE.width, height: o.height ?? SHAPE_SIZE.height, index: o.index }),
      strokeColor: strokeHex(o.stroke), backgroundColor: fillHex(o.fill), frameId: o.frameId ?? null,
      roundness: o.shape === "rectangle" ? { type: 3 } : o.shape === "diamond" ? { type: 2 } : null,
    },
  };
  if (o.label === undefined || o.label.trim() === "") return [shape];
  const { container, label } = labelFor(shape, o.label, { index: o.labelIndex ?? null });
  return [container, label];
}

function pointsOf(points: Point[]): { x: number; y: number; width: number; height: number; points: Point[] } {
  if (points.length < 2) throw new DraftError("線至少要 2 個點");
  if (points.length > MAX_LINE_POINTS) throw new DraftError(`一條線最多 ${MAX_LINE_POINTS} 個點`);
  if (points.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every((n) => typeof n === "number" && Number.isFinite(n)))) {
    throw new DraftError("線的每個點要是 [x, y]");
  }
  const [x, y] = points[0]!;
  const rel = points.map(([px, py]) => [px - x, py - y] as Point);
  const xs = rel.map((p) => p[0]), ys = rel.map((p) => p[1]);
  return { x, y, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys), points: rel };
}

/** a straight or bent line through points on the space, joined to nothing; an arrow when it has an arrowhead */
export function buildLine(o: { points: Point[]; arrowhead?: Arrowhead; stroke?: string; frameId?: string | null; index: string | null }): ElementInput {
  const p = pointsOf(o.points);
  const head = o.arrowhead ?? "none";
  if (!["none", "end", "both"].includes(head)) throw new DraftError(`箭頭只能是 none、end、both，不是「${head}」`);
  const type = head === "none" ? "line" : "arrow";
  const id = newElementId();
  return {
    id, kind: "shape", text: "",
    data: {
      ...elementBase(id, type, { x: p.x, y: p.y, width: p.width, height: p.height, index: o.index }),
      strokeColor: strokeHex(o.stroke), frameId: o.frameId ?? null,
      points: p.points, lastCommittedPoint: null, startBinding: null, endBinding: null,
      startArrowhead: head === "both" ? "arrow" : null, endArrowhead: head === "none" ? null : "arrow",
      ...(type === "arrow" ? { elbowed: false } : {}),
    },
  };
}

/** a freehand line through points on the space */
export function buildDraw(o: { points: Point[]; stroke?: string; frameId?: string | null; index: string | null }): ElementInput {
  const p = pointsOf(o.points);
  const id = newElementId();
  return {
    id, kind: "shape", text: "",
    data: {
      ...elementBase(id, "freedraw", { x: p.x, y: p.y, width: p.width, height: p.height, index: o.index }),
      strokeColor: strokeHex(o.stroke), frameId: o.frameId ?? null,
      points: p.points, pressures: [], simulatePressure: true, lastCommittedPoint: null,
    },
  };
}
