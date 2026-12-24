import { generateNKeysBetween } from "fractional-indexing";
import type { DiagramColor } from "./diagram-color";
import { MENTION_RE, unescapeLiteral } from "./links";
import {
  LOOP_KEY_MAX, LOOP_TEXT_MAX, buildLoopChart, buildLoopLink, buildLoopNode, findLoopLink, loopName,
  type LoopChartItem, type LoopDiagram, type LoopItem, type LoopLink, type LoopNode, type LoopNote, type LoopSign,
} from "./loop-diagram";

/**
 * What each action on a causal loop diagram changes (docs/superpowers/specs/2026-11-26-loop-diagram-design.md 5):
 * pure functions from the diagram as drawn to a list of changes, each an element before and after (null: not there).
 * The page applies them, saves them and keeps them for 復原.
 */
export interface LoopChange { id: string; before: LoopItem | null; after: LoopItem | null }
type Diagram = LoopDiagram<LoopItem>;

const update = <T extends LoopItem>(before: T, after: T): LoopChange => ({ id: before.id, before, after });
const made = (after: LoopItem): LoopChange => ({ id: after.id, before: null, after });
const gone = (before: LoopItem): LoopChange => ({ id: before.id, before, after: null });
const withData = <T extends LoopNode | LoopLink | LoopChartItem>(it: T, data: Partial<T["data"]>): T => {
  const next = { ...it.data, ...data } as Record<string, unknown>;
  for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
  return { ...it, data: next } as T;
};

/** keys for `n` new elements, after every one there (so `order` is the order they were made) */
export function loopOrdersAfter(d: Diagram, n: number): string[] {
  const last = [d.nodes.at(-1)?.data.order, d.links.at(-1)?.data.order].filter((o): o is string => !!o).sort().at(-1) ?? null;
  return generateNKeysBetween(last, null, n);
}

/** a variable on its own, with no words yet (the page edits it) */
export function addVariable(d: Diagram, id: string, o: { text?: string } = {}): LoopChange[] {
  const [order] = loopOrdersAfter(d, 1);
  return [made(buildLoopNode({ id, text: (o.text ?? "").slice(0, LOOP_TEXT_MAX), order: order! }))];
}

/** the next variable (Tab, ＋): a new one, and a + link to it */
export function addNextVariable(d: Diagram, fromId: string, id: string, linkId: string): LoopChange[] {
  if (!d.byId.has(fromId)) return [];
  const [nodeOrder, linkOrder] = loopOrdersAfter(d, 2);
  return [
    made(buildLoopNode({ id, text: "", order: nodeOrder! })),
    made(buildLoopLink({ id: linkId, from: fromId, to: id, order: linkOrder! })),
  ];
}

/** a link from one variable to another: never to itself, and not a second one the same way */
export function connectVariables(d: Diagram, from: string, to: string, linkId: string, sign: LoopSign = "+"): LoopChange[] {
  if (from === to || !d.byId.has(from) || !d.byId.has(to) || findLoopLink(d, from, to)) return [];
  const [order] = loopOrdersAfter(d, 1);
  return [made(buildLoopLink({ id: linkId, from, to, order: order!, sign }))];
}

/**
 * Variables and links deleted, with every link a deleted variable is on (the chart never is). A link not drawn, the
 * second between two variables the same way (two tabs linking them at once), goes with the one drawn, so it does not
 * show up in its place.
 */
export function removeLoopItems(d: Diagram, ids: Iterable<string>): LoopChange[] {
  const picked = new Set(ids);
  const out = new Map<string, LoopChange>();
  const pairs = new Set<string>();
  for (const l of d.links) {
    if (picked.has(l.id) || picked.has(l.data.from) || picked.has(l.data.to)) {
      out.set(l.id, gone(l));
      pairs.add(`${l.data.from} ${l.data.to}`);
    }
  }
  for (const l of d.undrawn) {
    if (picked.has(l.id) || picked.has(l.data.from) || picked.has(l.data.to) || pairs.has(`${l.data.from} ${l.data.to}`)) out.set(l.id, gone(l));
  }
  for (const n of d.nodes) if (picked.has(n.id)) out.set(n.id, gone(n));
  return [...out.values()];
}

/** links the other way round (one whose other way is there already, or turned round in the same go, stays) */
export function reverseLoopLinks(d: Diagram, ids: Iterable<string>): LoopChange[] {
  const taken = new Set(d.links.map((l) => `${l.data.from} ${l.data.to}`));
  const out: LoopChange[] = [];
  for (const id of new Set(ids)) {
    const l = d.linkById.get(id) as LoopLink | undefined;
    if (!l) continue;
    const back = `${l.data.to} ${l.data.from}`;
    if (taken.has(back)) continue;
    taken.delete(`${l.data.from} ${l.data.to}`);
    taken.add(back);
    out.push(update(l, withData(l, { from: l.data.to, to: l.data.from })));
  }
  return out;
}

/** a link's ends moved to other variables (its sign, delay and place kept); nothing when to itself or there already */
export function relinkLoop(d: Diagram, id: string, from: string, to: string): LoopChange[] {
  const l = d.linkById.get(id) as LoopLink | undefined;
  if (!l || from === to || !d.byId.has(from) || !d.byId.has(to)) return [];
  if (l.data.from === from && l.data.to === to) return [];
  if (findLoopLink(d, from, to)) return [];
  return [update(l, withData(l, { from, to }))];
}

export function setLoopText(d: Diagram, id: string, text: string): LoopChange[] {
  const n = d.byId.get(id) as LoopNode | undefined;
  const next = text.slice(0, LOOP_TEXT_MAX);
  return n && n.text !== next ? [update(n, { ...n, text: next })] : [];
}

export function setLoopColor(d: Diagram, ids: Iterable<string>, color: DiagramColor | undefined): LoopChange[] {
  return [...new Set(ids)].flatMap((id) => {
    const n = d.byId.get(id) as LoopNode | undefined;
    return n && n.data.color !== color ? [update(n, withData(n, { color }))] : [];
  });
}

export function setLoopSign(d: Diagram, ids: Iterable<string>, sign: LoopSign): LoopChange[] {
  return [...new Set(ids)].flatMap((id) => {
    const l = d.linkById.get(id) as LoopLink | undefined;
    return l && l.data.sign !== sign ? [update(l, withData(l, { sign }))] : [];
  });
}

export function setLoopDelay(d: Diagram, ids: Iterable<string>, delay: boolean): LoopChange[] {
  return [...new Set(ids)].flatMap((id) => {
    const l = d.linkById.get(id) as LoopLink | undefined;
    return l && !!l.data.delay !== delay ? [update(l, withData(l, { delay: delay ? true : undefined }))] : [];
  });
}

/**
 * A loop's name (one line; "" none) or its mark hidden, kept on the chart by the loop's key. Notes of loops that are no
 * longer there (`live`: the keys of the loops found now) are dropped at the same time. A chart lost from old data is
 * made again (as `newId`).
 */
export function setLoopNote(d: Diagram, key: string, note: { name?: string; hidden?: boolean }, live: ReadonlySet<string>, newId: string): LoopChange[] {
  if (key.length > LOOP_KEY_MAX) return [];
  const c = d.chart as LoopChartItem | null;
  const was = c?.data.loops ?? {};
  const loops: Record<string, LoopNote> = {};
  for (const [k, v] of Object.entries(was)) if (live.has(k) && k !== key) loops[k] = v;
  const old = was[key] ?? {};
  const name = note.name === undefined ? old.name : loopName(note.name) || undefined;
  const hidden = note.hidden === undefined ? old.hidden : note.hidden ? true : undefined;
  if (name || hidden) loops[key] = { ...(name ? { name } : {}), ...(hidden ? { hidden } : {}) };
  const next = Object.keys(loops).length ? loops : undefined;
  if (!c) return next ? [made(buildLoopChart({ id: newId, loops: next }))] : [];
  if (JSON.stringify(c.data.loops ?? null) === JSON.stringify(next ?? null)) return [];
  return [update(c, withData(c, { loops: next }))];
}

/** what pasted text makes (shared/src/loop-mermaid.ts): variables by a key of the paste's own, and links between them */
export interface LoopPaste {
  nodes: { key: string; text: string }[];
  links: { from: string; to: string; sign: LoopSign; delay: boolean }[];
}

/** a variable's words as read: mentions by their names, escapes gone, spaces as one */
export const loopWords = (text: string) =>
  unescapeLiteral(text.replace(MENTION_RE, (_m, _id: string, label: string) => label)).replace(/\s+/g, " ").trim();

/**
 * A paste put in. A variable whose words are those of one there already (or of one before it in the paste) is that
 * one; the others are new, after every one there. A link there already (the same way) is not made again, nor one to
 * itself. `nodes`: the variable each of the paste's is, in its order (to select); `byKey`: the variable each of the
 * paste's keys is.
 */
export function pasteLoops(d: Diagram, paste: LoopPaste, newId: () => string): { changes: LoopChange[]; nodes: string[]; byKey: Map<string, string> } {
  const named = new Map<string, string>();
  for (const n of d.nodes) {
    const w = loopWords(n.text);
    if (w && !named.has(w)) named.set(w, n.id);
  }
  const fresh: LoopNode[] = [];
  const idOf = new Map<string, string>();
  const seen = new Set(named.keys());
  let newCount = 0;
  for (const n of paste.nodes) {
    const w = loopWords(n.text);
    if (w && seen.has(w)) continue;
    newCount++;
    if (w) seen.add(w);
  }
  const orders = loopOrdersAfter(d, newCount + paste.links.length);
  let o = 0;
  for (const n of paste.nodes) {
    const w = loopWords(n.text);
    const at = w ? named.get(w) : undefined;
    if (at !== undefined) {
      idOf.set(n.key, at);
      continue;
    }
    const node = buildLoopNode({ id: newId(), text: n.text.slice(0, LOOP_TEXT_MAX), order: orders[o++]! });
    fresh.push(node);
    if (w) named.set(w, node.id);
    idOf.set(n.key, node.id);
  }
  const taken = new Set(d.links.map((l) => `${l.data.from} ${l.data.to}`));
  const links: LoopChange[] = [];
  for (const l of paste.links) {
    const from = idOf.get(l.from);
    const to = idOf.get(l.to);
    if (!from || !to || from === to) continue;
    const pair = `${from} ${to}`;
    if (taken.has(pair)) continue;
    taken.add(pair);
    links.push(made(buildLoopLink({ id: newId(), from, to, order: orders[o++]!, sign: l.sign, delay: l.delay })));
  }
  return { changes: [...fresh.map(made), ...links], nodes: [...new Set(paste.nodes.map((n) => idOf.get(n.key)!))], byKey: idOf };
}

/** what takes changes back */
export const invertLoop = (changes: readonly LoopChange[]): LoopChange[] =>
  [...changes].reverse().map((c) => ({ id: c.id, before: c.after, after: c.before }));
