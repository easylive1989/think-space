import { generateNKeysBetween } from "fractional-indexing";
import {
  buildMindNode, MIND_TEXT_MAX, orderBetween, type MindColor, type MindLayoutKind, type MindNode, type MindNodeData, type MindTree,
  type OutlineItem,
} from "./mind-map";

/**
 * What each action on a mind map changes: pure functions from the map as drawn (its tree) to a list of changes, each a
 * node before and after (null: not there). The page applies them, saves them and keeps them for 復原. They work on
 * the tree as it is drawn, so a node whose parent is gone (hung from the centre) is moved and added next to where it
 * is seen.
 */
export interface MindChange { id: string; before: MindNode | null; after: MindNode | null }
type Change = MindChange;
type Tree = MindTree<MindNode>;

const withData = (n: MindNode, data: Partial<MindNodeData>): MindNode => {
  const next = { ...n.data, ...data };
  for (const k of Object.keys(next) as (keyof MindNodeData)[]) if (next[k] === undefined) delete next[k];
  return { ...n, data: next };
};
const change = (before: MindNode, after: MindNode): Change => ({ id: before.id, before, after });
const kidsOf = (tree: Tree, id: string) => tree.childrenOf.get(id) ?? [];

/** an order key at the end of these siblings */
const atEnd = (kids: readonly MindNode[]) => orderBetween(kids.at(-1)?.data.order ?? null, null);

/** past this many characters a key is given up for fresh ones (the server takes at most 64) */
const ORDER_ROOM = 48;

/**
 * Nodes put into the same gap again and again (Enter after the newest one, while a later sibling is there) make
 * longer and longer keys. Past ORDER_ROOM, the siblings (`kids`, without the node) get fresh short keys in the order
 * they are drawn, and the node the one at `at`: its key, and the changes to them.
 */
function freshKeys(kids: readonly MindNode[], at: number): { order: string; others: Change[] } {
  const keys: string[] = [];
  let key: string | null = null;
  for (let i = 0; i <= kids.length; i++) keys.push((key = orderBetween(key, null)));
  const others = kids.flatMap((k, i) => {
    const fresh = keys[i < at ? i : i + 1]!;
    return k.data.order === fresh ? [] : [change(k, withData(k, { order: fresh }))];
  });
  return { order: keys[at]!, others };
}

/**
 * Keys for `n` new siblings put together at `at` among `kids` (without them), in order, and the changes to the others:
 * past ORDER_ROOM every sibling gets a fresh short key (many put into one gap, one at a time).
 */
export function keysAt(kids: readonly MindNode[], at: number, n: number): { orders: string[]; others: MindChange[] } {
  const before = kids[at - 1]?.data.order ?? null;
  let next = kids[at]?.data.order ?? null;
  if (before !== null && next !== null && before >= next) next = null;
  let orders: string[];
  try {
    orders = generateNKeysBetween(before, next, n);
  } catch {
    orders = [];
    let key = before;
    for (let i = 0; i < n; i++) orders.push((key = orderBetween(key, next)));
  }
  if (orders.every((o) => o.length <= ORDER_ROOM)) return { orders, others: [] };
  const keys: string[] = [];
  let key: string | null = null;
  for (let i = 0; i < kids.length + n; i++) keys.push((key = orderBetween(key, null)));
  const others = kids.flatMap((k, i) => {
    const fresh = keys[i < at ? i : i + n]!;
    return k.data.order === fresh ? [] : [change(k, withData(k, { order: fresh }))];
  });
  return { orders: keys.slice(at, at + n), others };
}

/** the parent, unfolded, when a node is put under it while it is folded */
export function unfold(tree: Tree, parentId: string): Change[] {
  const p = tree.byId.get(parentId);
  return p?.data.folded ? [change(p, withData(p, { folded: undefined }))] : [];
}

export function addChild(tree: Tree, parentId: string, id: string, text = ""): Change[] {
  if (!tree.byId.has(parentId)) return [];
  const node = buildMindNode({ id, text, parent: parentId, order: atEnd(kidsOf(tree, parentId)) });
  return [...unfold(tree, parentId), { id, before: null, after: node }];
}

/** a new node right after `id` among its siblings; the centre has none, so there it is its last child */
export function addSibling(tree: Tree, id: string, newId: string, text = ""): Change[] {
  const n = tree.byId.get(id);
  if (!n) return [];
  const parent = tree.parentOf.get(id);
  if (parent === undefined) return addChild(tree, id, newId, text);
  const kids = kidsOf(tree, parent);
  // the next one with a later key (two tabs adding at once may have given two the same key)
  const next = kids.slice(kids.indexOf(n) + 1).find((k) => k.data.order > n.data.order);
  let order = orderBetween(n.data.order, next?.data.order ?? null);
  let others: Change[] = [];
  if (order.length > ORDER_ROOM) ({ order, others } = freshKeys(kids, kids.indexOf(n) + 1));
  const node = buildMindNode({ id: newId, text, parent, order });
  return [...others, { id: newId, before: null, after: node }];
}

export function setText(tree: Tree, id: string, text: string): Change[] {
  const n = tree.byId.get(id);
  // longer words are not saved (a long note belongs in an article)
  const words = text.slice(0, MIND_TEXT_MAX);
  return n && n.text !== words ? [change(n, { ...n, text: words })] : [];
}

/** each node and every node below it */
export function branchIds(tree: Tree, ids: Iterable<string>): string[] {
  const out = new Set<string>();
  const walk = (id: string) => {
    if (out.has(id)) return;
    out.add(id);
    for (const k of kidsOf(tree, id)) walk(k.id);
  };
  for (const id of ids) if (tree.byId.has(id)) walk(id);
  return [...out];
}

/** the nodes and their branches; never the centre */
export function removeBranches(tree: Tree, ids: Iterable<string>): Change[] {
  return branchIds(tree, [...ids].filter((id) => id !== tree.root.id)).map((id) => ({ id, before: tree.byId.get(id)!, after: null }));
}

/** true when `id` is `ancestor` or below it */
export function isUnder(tree: Tree, id: string, ancestor: string): boolean {
  for (let at: string | undefined = id; at !== undefined; at = tree.parentOf.get(at)) if (at === ancestor) return true;
  return false;
}

/**
 * `id` and its branch moved under `parentId`, before its child `beforeId` (null: last). Null when it cannot go there
 * (the centre, or under itself); no changes when it is already there.
 */
export function moveBranch(tree: Tree, id: string, parentId: string, beforeId: string | null): Change[] | null {
  const n = tree.byId.get(id);
  if (!n || id === tree.root.id || !tree.byId.has(parentId) || isUnder(tree, parentId, id)) return null;
  const kids = kidsOf(tree, parentId).filter((k) => k.id !== id);
  const at = beforeId === null ? kids.length : kids.findIndex((k) => k.id === beforeId);
  if (at < 0) return null;
  const same = tree.parentOf.get(id) === parentId;
  // already right there
  const now = kidsOf(tree, parentId).findIndex((k) => k.id === id);
  if (same && now === at) return [];
  // (siblings sharing a key, from two tabs adding at once, may still sort it next to where it was put)
  let order = orderBetween(kids[at - 1]?.data.order ?? null, kids[at]?.data.order ?? null);
  let others: Change[] = [];
  if (order.length > ORDER_ROOM) ({ order, others } = freshKeys(kids, at));
  return [...unfold(tree, parentId), ...others, change(n, withData(n, { parent: parentId, order }))];
}

/** one place up (-1) or down (1) among its siblings; null at either end */
export function shiftBranch(tree: Tree, id: string, delta: -1 | 1): Change[] | null {
  const parent = tree.parentOf.get(id);
  if (parent === undefined) return null;
  const kids = kidsOf(tree, parent);
  const i = kids.findIndex((k) => k.id === id);
  const to = i + delta;
  if (to < 0 || to >= kids.length) return null;
  const before = delta < 0 ? kids[to]!.id : kids[to + 1]?.id ?? null;
  return moveBranch(tree, id, parent, before);
}

export function setFolded(tree: Tree, id: string, folded: boolean): Change[] {
  const n = tree.byId.get(id);
  if (!n || !!n.data.folded === folded || (folded && kidsOf(tree, id).length === 0)) return [];
  return [change(n, withData(n, { folded: folded ? true : undefined }))];
}

/** a main branch's colour (undefined: the next one in turn) */
export function setColor(tree: Tree, id: string, color: MindColor | undefined): Change[] {
  const n = tree.byId.get(id);
  if (!n || tree.parentOf.get(id) !== tree.root.id || n.data.color === color) return [];
  return [change(n, withData(n, { color }))];
}

/** every branch to the right ("right"), all around the centre ("radial"), or shared out to both sides (undefined) */
export function setLayout(tree: Tree, layout: MindLayoutKind | undefined): Change[] {
  const r = tree.root;
  return r.data.layout === layout ? [] : [change(r, withData(r, { layout }))];
}

/** pasted lines, as branches at the end of `parentId`'s children */
export function pasteOutline(tree: Tree, parentId: string, items: readonly OutlineItem[], newId: () => string): Change[] {
  if (!tree.byId.has(parentId) || items.length === 0) return [];
  const out: Change[] = [...unfold(tree, parentId)];
  const add = (item: OutlineItem, parent: string, order: string) => {
    const node = buildMindNode({ id: newId(), text: item.text, parent, order });
    out.push({ id: node.id, before: null, after: node });
    let key: string | null = null;
    for (const c of item.children) add(c, node.id, (key = orderBetween(key, null)));
  };
  let key: string | null = kidsOf(tree, parentId).at(-1)?.data.order ?? null;
  for (const item of items) add(item, parentId, (key = orderBetween(key, null)));
  return out;
}

/** the selected nodes without those below another selected one: what a copy writes */
export function topmost(tree: Tree, ids: Iterable<string>): string[] {
  const all = [...ids].filter((id) => tree.byId.has(id));
  return all.filter((id) => !all.some((other) => other !== id && isUnder(tree, id, other)));
}

/** what undoes `changes` */
export const invert = (changes: readonly Change[]): Change[] =>
  [...changes].reverse().map((c) => ({ id: c.id, before: c.after, after: c.before }));
