import { newElementId } from "./elements";
import { isDiagramColor, type DiagramColor } from "./diagram-color";
import { isOrderKey } from "./mind-map";
import type { ElementInput } from "./model";

/**
 * A causal loop diagram (系統循環圖, 2026-11-26; docs/superpowers/specs/2026-11-26-loop-diagram-design.md): a board
 * whose elements are its variables (kind "node"), the links between them (kind "link": from a cause to its effect, +
 * or −, maybe with a delay) and one chart (kind "chart": the names given to its loops and the loops whose marks are
 * hidden), each with data of `type: "loop"`. A variable's words are its element's `text` (several lines, with
 * mentions), searched like a card's; a link has no words. The loops are not kept: they are found from the links
 * (loop-find.ts). `order` is when each was made (a fractional index): the loops' numbers and the layout start from it.
 */

export const LOOP_SIGNS = ["+", "-"] as const;
export type LoopSign = (typeof LOOP_SIGNS)[number];
/** what a sign is called on the page */
export const LOOP_SIGN_NAMES: Record<LoopSign, string> = { "+": "＋", "-": "−" };

export interface LoopNodeData { type: "loop"; order: string; color?: DiagramColor }
export interface LoopLinkData { type: "loop"; from: string; to: string; order: string; sign: LoopSign; delay?: true }
/** what the owner gave a loop: a name, its mark hidden */
export interface LoopNote { name?: string; hidden?: true }
/** `loops`: each loop's note, by its key (loop-find.ts: the ids of its links, sorted, joined by spaces) */
export interface LoopChartData { type: "loop"; loops?: Record<string, LoopNote> }

export type LoopNode = { id: string; kind: "node"; text: string; data: LoopNodeData };
export type LoopLink = { id: string; kind: "link"; text: string; data: LoopLinkData };
export type LoopChartItem = { id: string; kind: "chart"; text: string; data: LoopChartData };
export type LoopItem = LoopNode | LoopLink | LoopChartItem;

/** a variable's words are at most this long */
export const LOOP_TEXT_MAX = 1_000;
/** a loop's name, one line */
export const LOOP_NAME_MAX = 60;
/** how many loops may have a note */
export const LOOP_NOTES_MAX = 200;
/** a loop's key is at most this long (a loop of about 95 links, ids being 20 characters); a longer loop has no note */
export const LOOP_KEY_MAX = 2_000;
/** how many variables and links one paste may add */
export const LOOP_PASTE_MAX = 500;
export const LOOP_ADD_LINKS_MAX = 1_000;

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const NODE_KEYS = new Set(["type", "order", "color"]);
const LINK_KEYS = new Set(["type", "from", "to", "order", "sign", "delay"]);
const CHART_KEYS = new Set(["type", "loops"]);
const NOTE_KEYS = new Set(["name", "hidden"]);

const record = (data: unknown): Record<string, unknown> | undefined =>
  typeof data === "object" && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : undefined;
const only = (d: Record<string, unknown>, keys: Set<string>) => d.type === "loop" && Object.keys(d).every((k) => keys.has(k));
export const isLoopSign = (v: unknown): v is LoopSign => LOOP_SIGNS.includes(v as LoopSign);

/** a variable's data, when `data` is exactly that (nothing more); undefined otherwise */
export function loopNodeData(data: unknown): LoopNodeData | undefined {
  const d = record(data);
  if (!d || !only(d, NODE_KEYS) || !isOrderKey(d.order)) return undefined;
  if (d.color !== undefined && !isDiagramColor(d.color)) return undefined;
  return d as unknown as LoopNodeData;
}

/** a link's data: between two variables, never one to itself */
export function loopLinkData(data: unknown): LoopLinkData | undefined {
  const d = record(data);
  if (!d || !only(d, LINK_KEYS) || !isOrderKey(d.order) || !isLoopSign(d.sign)) return undefined;
  if (typeof d.from !== "string" || typeof d.to !== "string" || !ID_RE.test(d.from) || !ID_RE.test(d.to) || d.from === d.to) return undefined;
  if (d.delay !== undefined && d.delay !== true) return undefined;
  return d as unknown as LoopLinkData;
}

/** a loop's name as kept: one line, trimmed, cut to its longest; "" is none */
export const loopName = (typed: string) => typed.replace(/\s+/g, " ").trim().slice(0, LOOP_NAME_MAX);

/** a note as it must be: a name (one line, not too long) and hidden, at least one of them */
function loopNote(v: unknown): v is LoopNote {
  const n = record(v);
  if (!n || !Object.keys(n).every((k) => NOTE_KEYS.has(k)) || Object.keys(n).length === 0) return false;
  if (n.hidden !== undefined && n.hidden !== true) return false;
  if (n.name !== undefined && (typeof n.name !== "string" || n.name === "" || n.name !== loopName(n.name))) return false;
  return true;
}

export function loopChartData(data: unknown): LoopChartData | undefined {
  const d = record(data);
  if (!d || !only(d, CHART_KEYS)) return undefined;
  if (d.loops !== undefined) {
    const loops = record(d.loops);
    if (!loops) return undefined;
    const keys = Object.keys(loops);
    if (keys.length > LOOP_NOTES_MAX) return undefined;
    for (const k of keys) {
      if (k.length === 0 || k.length > LOOP_KEY_MAX || !k.split(" ").every((id) => ID_RE.test(id)) || !loopNote(loops[k])) return undefined;
    }
  }
  return d as unknown as LoopChartData;
}

type Elementish = Pick<ElementInput, "id" | "kind" | "text" | "data">;

/** true for one of a loop diagram's elements, its data as it must be */
export function isLoopItem(el: Pick<ElementInput, "kind" | "data">): boolean {
  return el.kind === "node" ? !!loopNodeData(el.data)
    : el.kind === "link" ? !!loopLinkData(el.data)
    : el.kind === "chart" ? !!loopChartData(el.data)
    : false;
}

/** a loop diagram's elements among a board's */
export function loopItemsOf<T extends Elementish>(elements: readonly T[]): (T & LoopItem)[] {
  return elements.filter((el): el is T & LoopItem => isLoopItem(el));
}

export function buildLoopNode(o: { id?: string; text: string; order: string; color?: DiagramColor }): LoopNode {
  return { id: o.id ?? newElementId(), kind: "node", text: o.text, data: { type: "loop", order: o.order, ...(o.color ? { color: o.color } : {}) } };
}

export function buildLoopLink(o: { id?: string; from: string; to: string; order: string; sign?: LoopSign; delay?: boolean }): LoopLink {
  return {
    id: o.id ?? newElementId(), kind: "link", text: "",
    data: { type: "loop", from: o.from, to: o.to, order: o.order, sign: o.sign ?? "+", ...(o.delay ? { delay: true as const } : {}) },
  };
}

export function buildLoopChart(o: { id?: string; loops?: Record<string, LoopNote> } = {}): LoopChartItem {
  return { id: o.id ?? newElementId(), kind: "chart", text: "", data: { type: "loop", ...(o.loops && Object.keys(o.loops).length ? { loops: o.loops } : {}) } };
}

/** made first first: by the key, then the id (two tabs adding at once may give two the same key) */
export const loopOrder = (a: { id: string; data: { order: string } }, b: { id: string; data: { order: string } }) =>
  a.data.order < b.data.order ? -1 : a.data.order > b.data.order ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

type Like = { id: string; kind?: string; text: string; data: unknown };

/** a loop diagram as it is drawn */
export interface LoopDiagram<T extends Like = LoopItem> {
  /** in the order they were made */
  nodes: (T & { data: LoopNodeData })[];
  byId: Map<string, T & { data: LoopNodeData }>;
  /** the links drawn (both ends there, one each way between two variables), in the order they were made */
  links: (T & { data: LoopLinkData })[];
  linkById: Map<string, T & { data: LoopLinkData }>;
  /** the links not drawn: a second between the same two variables the same way, one to itself or to a variable not there */
  undrawn: (T & { data: LoopLinkData })[];
  /** each variable's links out, and in, in the order they were made; one without any has no entry */
  outOf: Map<string, (T & { data: LoopLinkData })[]>;
  inTo: Map<string, (T & { data: LoopLinkData })[]>;
  chart: (T & { data: LoopChartData }) | null;
}

/**
 * The diagram a loop diagram's live elements make (their data checked already: loopItemsOf). A link whose end is not
 * there (deleted in one tab while another linked to it) is not drawn, nor one to itself, nor a second from the same
 * cause to the same effect (two tabs linking them at once: the first made is drawn); with two charts (never saved so),
 * the first by id is taken.
 */
export function loopDiagramOf<T extends Like>(items: readonly T[]): LoopDiagram<T> {
  type N = T & { data: LoopNodeData };
  type L = T & { data: LoopLinkData };
  type C = T & { data: LoopChartData };
  const nodes: N[] = [];
  const links: L[] = [];
  let chart: C | null = null;
  for (const it of items) {
    if ((it.data as { type?: unknown } | null)?.type !== "loop") continue;
    if (it.kind === "node") nodes.push(it as N);
    else if (it.kind === "link") links.push(it as L);
    else if (it.kind === "chart" && (!chart || it.id < chart.id)) chart = it as C;
  }
  nodes.sort(loopOrder);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const pairs = new Set<string>();
  const drawn = links.filter((l) => l.data.from !== l.data.to && byId.has(l.data.from) && byId.has(l.data.to)).sort(loopOrder).filter((l) => {
    const pair = `${l.data.from} ${l.data.to}`;
    if (pairs.has(pair)) return false;
    pairs.add(pair);
    return true;
  });
  const outOf = new Map<string, L[]>();
  const inTo = new Map<string, L[]>();
  const add = (m: Map<string, L[]>, k: string, l: L) => {
    const list = m.get(k);
    if (list) list.push(l);
    else m.set(k, [l]);
  };
  for (const l of drawn) {
    add(outOf, l.data.from, l);
    add(inTo, l.data.to, l);
  }
  const shown = new Set(drawn);
  return { nodes, byId, links: drawn, linkById: new Map(drawn.map((l) => [l.id, l])), undrawn: links.filter((l) => !shown.has(l)), outOf, inTo, chart };
}

/** the link from one variable to another, as drawn */
export function findLoopLink<T extends Like>(d: LoopDiagram<T>, from: string, to: string): (T & { data: LoopLinkData }) | undefined {
  return d.outOf.get(from)?.find((l) => l.data.to === to);
}
