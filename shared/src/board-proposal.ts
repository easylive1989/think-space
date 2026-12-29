import { mindDeclined } from "./mind-declined";
import type { ElementInput } from "./model";
import { plainText } from "./text-color";

/**
 * What AI 生成 proposes for a board, as the page reads it (docs/superpowers/specs/2026-12-02-ai-proposals-design.md,
 * Task 3): each element it touches as the board has it (`before`) and as it would be (`after`); null: not there.
 */
export interface BoardProposalContent {
  before: Record<string, ElementInput | null>;
  after: Record<string, ElementInput | null>;
}

/** one element a proposal would add, change or remove, in words for a list */
export interface BoardChange {
  id: string;
  change: "added" | "changed" | "removed";
  kind: ElementInput["kind"];
  /** its words (as it would be; a removed one's as it is): the first line, without marks; "" when it has none */
  label: string;
  /** a changed element's words before, when they are other ones */
  was?: string;
  /** a link's ends, in words where the proposal holds them ("" when it does not) */
  ends?: { from: string; to: string };
}

const LABEL_MAX = 80;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** an element's words on one line */
export function changeLabel(e: Pick<ElementInput, "text"> | null | undefined): string {
  const line = plainText(e?.text ?? "").split("\n").map((l) => l.trim()).find((l) => l) ?? "";
  const plain = line.replace(/\\([\\[\]{}|*_`#>~-])/g, "$1");
  return plain.length > LABEL_MAX ? `${plain.slice(0, LABEL_MAX)}…` : plain;
}

/** an element without what an arrow bound to it adds (Excalidraw's `boundElements`): that alone is not a change to show */
const unbound = (e: ElementInput | null): unknown => {
  if (!e || !e.data || typeof e.data !== "object") return e;
  const { boundElements: _, ...data } = e.data as Record<string, unknown>;
  return { ...e, data };
};
/** whether a proposal's element is one of its changes to show and count (an arrow's other end, only bound to it, is not) */
export const showsChange = (before: ElementInput | null | undefined, after: ElementInput | null | undefined): boolean =>
  !same(unbound(before ?? null), unbound(after ?? null));

/** what a proposal would really change (an element put back as it was is none), added first, removed last */
export function boardChanges(p: BoardProposalContent): BoardChange[] {
  const name = (id: unknown) => (typeof id === "string" ? changeLabel(p.after[id] ?? p.before[id]) : "");
  const out: BoardChange[] = [];
  for (const id of Object.keys(p.after)) {
    const before = p.before[id] ?? null;
    const after = p.after[id] ?? null;
    if (!showsChange(before, after)) continue;
    const el = (after ?? before)!;
    const ends = el.kind === "link" ? (el.data as { from?: unknown; to?: unknown }) : undefined;
    const label = changeLabel(el);
    const was = before && after && changeLabel(before) !== label ? changeLabel(before) : undefined;
    out.push({
      id, change: !before ? "added" : !after ? "removed" : "changed", kind: el.kind, label,
      ...(was !== undefined ? { was } : {}),
      ...(ends ? { ends: { from: name(ends.from), to: name(ends.to) } } : {}),
    });
  }
  const order = { added: 0, changed: 1, removed: 2 };
  return out.sort((a, b) => order[a.change] - order[b.change]);
}

/**
 * the elements one cannot be without: a mind map's `parent`, a link's `from` and `to`; on a free board what an arrow is
 * bound to at its ends, what words are in (their shape, their arrow) and the frame an element is in
 */
const pointsAt = (e: ElementInput | null | undefined): string[] => {
  if (!e) return [];
  const data = e.data as Record<string, unknown> | null;
  if (!data || typeof data !== "object") return [];
  if (e.kind === "chart") return [];
  if (e.kind === "node" || e.kind === "link") {
    return (["parent", "from", "to"] as const).flatMap((key) => (typeof data[key] === "string" ? [data[key] as string] : []));
  }
  const bound = (["startBinding", "endBinding"] as const).flatMap((key) => {
    const id = (data[key] as { elementId?: unknown } | null | undefined)?.elementId;
    return typeof id === "string" ? [id] : [];
  });
  return [...bound, ...(["containerId", "frameId"] as const).flatMap((key) => (typeof data[key] === "string" ? [data[key] as string] : []))];
};

/** a free board's element (not a diagram's node, link or chart) with its Excalidraw fields */
const freeData = (e: ElementInput | null | undefined): Record<string, unknown> | undefined =>
  e && e.kind !== "node" && e.kind !== "link" && e.kind !== "chart" && e.data && typeof e.data === "object"
    ? (e.data as Record<string, unknown>) : undefined;
/** what a free board's element is bound to: an arrow's two ends, words' shape or arrow (not its frame) */
const boundTo = (e: ElementInput | null | undefined): string[] => {
  const data = freeData(e);
  if (!data) return [];
  const ends = (["startBinding", "endBinding"] as const).flatMap((key) => {
    const id = (data[key] as { elementId?: unknown } | null | undefined)?.elementId;
    return typeof id === "string" ? [id] : [];
  });
  return typeof data.containerId === "string" ? [...ends, data.containerId] : ends;
};
const containerOf = (e: ElementInput | null | undefined): string | undefined => {
  const id = freeData(e)?.containerId;
  return typeof id === "string" ? id : undefined;
};
const PLACE = ["x", "y", "width", "height", "angle", "points"] as const;
/** whether a free board's element is somewhere else, or another size, than it was */
const moved = (before: ElementInput | null | undefined, after: ElementInput | null | undefined): boolean => {
  const a = freeData(before);
  const b = freeData(after);
  return !!a && !!b && PLACE.some((key) => !same(a[key], b[key]));
};


/** a board's element, as far as what it hangs from goes */
export type BoardPlace = Pick<ElementInput, "id" | "data">;

/** a mind map node's parent, "" for the centre; undefined for anything else */
const hangsFrom = (e: Pick<ElementInput, "data"> | null | undefined): string | undefined => {
  const data = e?.data as { type?: unknown; parent?: unknown } | null | undefined;
  if (data?.type !== "mind") return undefined;
  return typeof data.parent === "string" ? data.parent : "";
};

/**
 * on a mind map, what `out` leaves out and what has to go with it, so that the map written has no loop and no node
 * under one that is not there (mind-declined.ts, proved). `board`: every element the board has; a loop may go through
 * nodes the proposal does not touch
 */
function mindLeftOut(p: BoardProposalContent, out: ReadonlySet<string>, board: Iterable<BoardPlace>): Set<string> {
  const was = new Map<string, string>();
  const put = (map: Map<string, string>, id: string, e: Pick<ElementInput, "data"> | null | undefined) => {
    const parent = hangsFrom(e);
    if (parent === undefined) map.delete(id);
    else map.set(id, parent);
  };
  for (const e of board) put(was, e.id, e);
  for (const id of Object.keys(p.after)) put(was, id, p.before[id]);
  const next = new Map(was);
  for (const id of Object.keys(p.after)) put(next, id, p.after[id]);
  // (one hung from by name alone counts as there: whether it is is not known here, and applying refuses it if it is not)
  for (const parent of [...was.values(), ...next.values()]) {
    if (parent && !was.has(parent) && !next.has(parent)) { was.set(parent, ""); next.set(parent, ""); }
  }
  return mindDeclined([...new Set([...was.keys(), ...next.keys()])], was, next, [...out]);
}

/**
 * Leaving out some of a proposal's changes (`declined`: the elements kept as the board has them) leaves out what
 * cannot be without them too: what would point at a node not added after all (its links, its children), and the
 * deleting of a node that something kept still points at. On a free board what was drawn for one another goes
 * together: a shape and the words in it, and a shape moved with the arrows drawn to where it would be (a new arrow, an
 * arrow led another way). On a mind map the moves left in may go round in a ring (a under b under a): another of them
 * is left out too. All of them, the given ones too. `board`: every element of the board as it is, which a mind map's
 * ring may go through; without it only the proposal's own are known.
 */
export function declinedWith(p: BoardProposalContent, declined: Iterable<string>, board: Iterable<BoardPlace> = []): Set<string> {
  const out = new Set([...declined].filter((id) => id in p.after));
  const now = (id: string) => (out.has(id) ? p.before[id] : p.after[id]) ?? null;
  for (let again = true; again;) {
    again = false;
    for (const id of Object.keys(p.after)) {
      for (const ref of pointsAt(now(id))) {
        if (!(ref in p.after) || now(ref)) continue;
        // (kept as it was, it points at what the proposal deletes: that stays too; else it is left out itself)
        const also = out.has(id) ? ref : id;
        if (out.has(also)) continue;
        out.add(also);
        again = true;
      }
    }
    for (const id of Object.keys(p.after)) {
      // words and what they are in (a shape, an arrow) are one: sized and placed for one another
      const holder = containerOf(p.after[id]) ?? containerOf(p.before[id]);
      if (holder !== undefined && holder in p.after && out.has(id) !== out.has(holder)) {
        out.add(id);
        out.add(holder);
        again = true;
      }
      // an arrow drawn to where a shape would be moved to: not without the move; led back, the shape goes back too
      const led = !p.before[id] || moved(p.before[id], p.after[id]);
      if (!led || !p.after[id]) continue;
      for (const at of boundTo(p.after[id])) {
        if (!(at in p.after) || !moved(p.before[at], p.after[at]) || out.has(id) === out.has(at)) continue;
        if (out.has(id) && !p.before[id]) continue;
        out.add(id);
        out.add(at);
        again = true;
      }
    }
    for (const id of mindLeftOut(p, out, board)) {
      if (!(id in p.after) || out.has(id)) continue;
      out.add(id);
      again = true;
    }
  }
  return out;
}

type Bound = { id?: unknown; type?: unknown };
const boundOf = (e: ElementInput | null | undefined): Bound[] => {
  const list = freeData(e)?.boundElements;
  return Array.isArray(list) ? (list as Bound[]) : [];
};
const ids = (list: Bound[]) => list.map((b) => b.id).filter((id): id is string => typeof id === "string").sort();

/**
 * A proposal without what is left out of it: those elements stay as the board has them. On a free board an element
 * lists what is bound to it (Excalidraw's `boundElements`: its arrows, its words), which follows what is there after
 * all: of the proposal's elements just those that are there and bound to it (an arrow added onto a shape whose own
 * change is left out; not an arrow not added, nor words deleted), with what the proposal does not touch as listed.
 */
export function withoutDeclined<P extends BoardProposalContent>(p: P, declined: ReadonlySet<string>): P {
  const after: Record<string, ElementInput | null> = Object.fromEntries(
    Object.keys(p.after).map((id) => [id, declined.has(id) ? p.before[id] ?? null : p.after[id] ?? null]));
  if (!declined.size) return { ...p, after };
  const onto = new Map<string, string[]>();
  for (const [id, el] of Object.entries(after)) {
    for (const at of new Set(boundTo(el))) onto.set(at, [...(onto.get(at) ?? []), id]);
  }
  for (const [id, el] of Object.entries(after)) {
    const data = freeData(el);
    if (!el || !data) continue;
    const list = boundOf(el);
    const bound = onto.get(id) ?? [];
    const kept = list.filter((b) => typeof b.id !== "string" || !(b.id in after) || bound.includes(b.id));
    const has = new Set(kept.map((b) => b.id));
    const known = [...boundOf(p.before[id]), ...boundOf(p.after[id])];
    const more = bound.filter((b) => !has.has(b)).map((b): Bound =>
      known.find((k) => k.id === b) ?? { id: b, type: freeData(after[b])?.type === "text" ? "text" : "arrow" });
    if (kept.length === list.length && !more.length) continue;
    const was = p.before[id];
    const fixed = [...kept, ...more];
    // (the same ones as the board has it: as it lists them, so an element that is as it was is not a change)
    const boundElements = was && same(ids(fixed), ids(boundOf(was))) ? freeData(was)?.boundElements : fixed;
    const next = { ...el, data: { ...data, ...(boundElements === undefined ? {} : { boundElements }) } };
    if (boundElements === undefined) delete (next.data as Record<string, unknown>).boundElements;
    after[id] = same(next, was) ? was! : next;
  }
  return { ...p, after };
}
