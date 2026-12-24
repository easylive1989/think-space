import { generateKeyBetween } from "fractional-indexing";
import { indicesAfter, newElementId } from "./elements";
import { isFolderColor, type ElementInput, type FolderColor } from "./model";

/**
 * A mind map (心智圖, 2026-11-26): a board whose elements are its nodes, kind "node" with this data. A node's words are
 * its element's `text` (several lines, with mentions), so they are searched and mentioned like a card's. One node has
 * no parent, the centre (中心主題); every other node hangs from one, in the order of `order` among its siblings.
 */

/** the colours a main branch may take: the site's folder colours */
export type MindColor = FolderColor;

export interface MindNodeData {
  type: "mind";
  /** the node it hangs from; null only for the centre, which a map has exactly one of */
  parent: string | null;
  /** its place among its siblings: a fractional index, so two tabs adding at once never renumber each other */
  order: string;
  /** a main branch's colour (a child of the centre); absent: the next one in turn */
  color?: MindColor;
  /** its children are hidden */
  folded?: true;
  /**
   * the centre only: "right" every branch grows to the right; "radial" main branches spread all around the centre, each
   * one's branches packed near it (like a hand-drawn map); absent: branches are shared out to both sides
   */
  layout?: MindLayoutKind;
}

/** how a map is laid out, besides the default (both sides) */
export type MindLayoutKind = "right" | "radial";
export const MIND_LAYOUTS: readonly MindLayoutKind[] = ["right", "radial"];

/** a mind map's node as an element */
export type MindNode = { id: string; text: string; data: MindNodeData };

/** a node's words are at most this long (a long note belongs in an article) */
export const MIND_TEXT_MAX = 5_000;
/** how many nodes one paste may add */
export const MIND_PASTE_MAX = 1_000;

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ORDER_RE = /^[0-9A-Za-z]{1,64}$/;
const KEYS = new Set(["type", "parent", "order", "color", "folded", "layout"]);

/** true for a key fractional-indexing can place another key next to */
export function isOrderKey(order: unknown): order is string {
  if (typeof order !== "string" || !ORDER_RE.test(order)) return false;
  try {
    generateKeyBetween(order, null);
    return true;
  } catch {
    return false;
  }
}

/** a mind node's data, when `data` is exactly that (nothing more); undefined otherwise */
export function mindNodeData(data: unknown): MindNodeData | undefined {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const d = data as Record<string, unknown>;
  if (d.type !== "mind" || !Object.keys(d).every((k) => KEYS.has(k))) return undefined;
  if (d.parent !== null && !(typeof d.parent === "string" && ID_RE.test(d.parent))) return undefined;
  if (!isOrderKey(d.order)) return undefined;
  if (d.color !== undefined && !isFolderColor(d.color)) return undefined;
  if (d.folded !== undefined && d.folded !== true) return undefined;
  if (d.layout !== undefined && (!MIND_LAYOUTS.includes(d.layout as MindLayoutKind) || d.parent !== null)) return undefined;
  return d as unknown as MindNodeData;
}

/** the mind nodes among a board's elements */
export function mindNodesOf<T extends Pick<ElementInput, "id" | "kind" | "text" | "data">>(elements: readonly T[]): (T & { data: MindNodeData })[] {
  return elements.filter((el): el is T & { data: MindNodeData } => el.kind === "node" && mindNodeData(el.data) !== undefined);
}

export function buildMindNode(o: {
  id?: string; text: string; parent: string | null; order: string; color?: MindColor; folded?: true; layout?: MindLayoutKind;
}): ElementInput & { data: MindNodeData } {
  const data: MindNodeData = {
    type: "mind", parent: o.parent, order: o.order,
    ...(o.color ? { color: o.color } : {}), ...(o.folded ? { folded: true as const } : {}), ...(o.layout ? { layout: o.layout } : {}),
  };
  return { id: o.id ?? newElementId(), kind: "node", text: o.text, data };
}

/**
 * A key between two siblings' (null: the start or the end). Keys that cannot be read, or neighbours out of order (two
 * tabs that added at once may give two siblings the same key), still give a key the server takes: after `before`.
 */
export function orderBetween(before: string | null, after: string | null): string {
  if (before !== null && after !== null && before >= after) after = null;
  try {
    return generateKeyBetween(before, after);
  } catch {
    const key = before !== null ? indicesAfter(before, 1)[0]! : (() => {
      try {
        return generateKeyBetween(null, after!.replace(/0+$/, "") || null);
      } catch {
        return "a0";
      }
    })();
    return isOrderKey(key) ? key : generateKeyBetween(null, null);
  }
}

/** siblings in order: by their key, then their id (two tabs adding at once may give two the same key) */
export const mindOrder = (a: MindNode, b: MindNode) =>
  a.data.order < b.data.order ? -1 : a.data.order > b.data.order ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** a mind map as it is drawn */
export interface MindTree<T extends MindNode = MindNode> {
  root: T;
  byId: Map<string, T>;
  /** each node's parent as drawn; the centre has none */
  parentOf: Map<string, string>;
  /** each node's children as drawn, in order; a node without any has no entry */
  childrenOf: Map<string, T[]>;
}

/**
 * The tree a map's nodes make. Nothing is lost when they do not make one (a parent deleted in one tab while another
 * added under it, a loop): a node whose parent is not there hangs from the centre, with everything under it, and so
 * does one node of each loop. A second node without a parent hangs from the first. Null when there are no nodes.
 */
export function mindTree<T extends MindNode>(nodes: readonly T[]): MindTree<T> | null {
  if (nodes.length === 0) return null;
  const sorted = [...nodes].sort(mindOrder);
  const byId = new Map(sorted.map((n) => [n.id, n]));
  const root = sorted.find((n) => n.data.parent === null) ?? sorted[0]!;
  const parentOf = new Map<string, string>();
  for (const n of sorted) {
    if (n === root) continue;
    const p = n.data.parent;
    parentOf.set(n.id, p !== null && p !== n.id && byId.has(p) ? p : root.id);
  }
  // follow each node up to the centre; a node met again on the way is in a loop, which is cut there
  const done = new Set<string>([root.id]);
  for (const n of sorted) {
    const path = new Set<string>();
    let id = n.id;
    while (!done.has(id)) {
      if (path.has(id)) {
        parentOf.set(id, root.id);
        break;
      }
      path.add(id);
      id = parentOf.get(id)!;
    }
    for (const p of path) done.add(p);
  }
  const childrenOf = new Map<string, T[]>();
  for (const n of sorted) {
    const p = parentOf.get(n.id);
    if (p === undefined) continue;
    const kids = childrenOf.get(p);
    if (kids) kids.push(n);
    else childrenOf.set(p, [n]);
  }
  return { root, byId, parentOf, childrenOf };
}

/**
 * Branches as a Markdown list (each node a line, two spaces a level, a node's further lines under it): what is
 * copied, and what an exported map ends with. `from`: the branches written (default: the whole map); `text`: a
 * node's words as written (default: as they are).
 */
export function mindOutline<T extends MindNode>(tree: MindTree<T>, o: { from?: readonly string[]; text?: (n: T) => string } = {}): string {
  let out = "";
  const write = (n: T, depth: number) => {
    const [first = "", ...more] = (o.text ? o.text(n) : n.text).split("\n");
    out += `${"  ".repeat(depth)}- ${first}`.trimEnd() + "\n";
    for (const line of more) out += `${"  ".repeat(depth + 1)}${line}`.trimEnd() + "\n";
    for (const c of tree.childrenOf.get(n.id) ?? []) write(c, depth + 1);
  };
  for (const id of o.from ?? [tree.root.id]) {
    const n = tree.byId.get(id);
    if (n) write(n, 0);
  }
  return out;
}

export interface OutlineItem { text: string; children: OutlineItem[] }

const BULLET_RE = /^(?:[-*+]|\d{1,9}[.)])(?:\s+|$)/;
const CHECK_RE = /^\[[ xX]\](?:\s+|$)/;
const HEADING_RE = /^(#{1,6})(?:\s+|$)/;
/** a heading's level weighs more than any indentation, so a list under a heading is under it however it is indented */
const HEADING_STEP = 1_000_000;

const indentOf = (line: string) => {
  let n = 0;
  for (const ch of line) {
    if (ch === " ") n += 1;
    else if (ch === "\t") n += 4;
    else break;
  }
  return n;
};

/**
 * Pasted text as branches: each line a node, nested by indentation (a tab is four spaces). In a Markdown list (any
 * line has a marker: -, *, +, 1., 1)) markers and check boxes are dropped, and a line without one continues the item
 * before it; a heading holds what follows it. Blank lines are skipped; at most MIND_PASTE_MAX nodes.
 */
export function parseOutline(text: string): { items: OutlineItem[]; truncated: boolean } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const listed = lines.some((l) => BULLET_RE.test(l.trimStart()));
  const items: OutlineItem[] = [];
  const stack: { indent: number; item: OutlineItem }[] = [];
  let heading = 0;
  let count = 0;
  let last: OutlineItem | undefined;
  for (const line of lines) {
    let words = line.trim();
    if (!words) continue;
    let indent: number;
    const h = HEADING_RE.exec(words);
    if (h) {
      heading = h[1]!.length;
      indent = (heading - 1) * HEADING_STEP;
      words = words.slice(h[0].length);
    } else {
      indent = heading * HEADING_STEP + indentOf(line);
      const b = listed ? BULLET_RE.exec(words) : null;
      if (b) words = words.slice(b[0].length).replace(CHECK_RE, "");
      else if (listed && last) {
        last.text = `${last.text}\n${words}`.slice(0, MIND_TEXT_MAX);
        continue;
      }
    }
    if (count === MIND_PASTE_MAX) return { items, truncated: true };
    count++;
    const item: OutlineItem = { text: words.trim().slice(0, MIND_TEXT_MAX), children: [] };
    while (stack.length && stack.at(-1)!.indent >= indent) stack.pop();
    (stack.at(-1)?.item.children ?? items).push(item);
    stack.push({ indent, item });
    last = item;
  }
  return { items, truncated: false };
}

/** words Mermaid shows as they are inside a quoted label: what it would read as markup becomes its entity code */
function mermaidLabel(words: string): string {
  const shown = words.trim() ? words.trim() : "（空白）";
  return shown.split("\n").map((line) => line
    .replace(/#/g, "#35;").replace(/"/g, "#quot;").replace(/</g, "#lt;").replace(/>/g, "#gt;").replace(/`/g, "#96;"),
  ).join("<br>");
}

/**
 * The map as a Mermaid mindmap (GitHub and Obsidian draw it): the centre rounded, every other node a box, each label
 * quoted. `text`: a node's words as shown (an export gives mentions by their names).
 */
export function mindMermaid<T extends MindNode>(tree: MindTree<T>, o: { text?: (n: T) => string } = {}): string {
  const lines = ["mindmap"];
  let k = 0;
  const write = (n: T, depth: number) => {
    const label = mermaidLabel(o.text ? o.text(n) : n.text);
    lines.push(`${"  ".repeat(depth + 1)}${depth === 0 ? `root("${label}")` : `n${++k}["${label}"]`}`);
    for (const c of tree.childrenOf.get(n.id) ?? []) write(c, depth + 1);
  };
  write(tree.root, 0);
  return `${lines.join("\n")}\n`;
}
