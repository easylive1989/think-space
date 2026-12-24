import type { MindLayout, Placed } from "./layout";

export type ArrowKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

const middle = (p: Placed) => p.y + p.h / 2;

/**
 * its siblings top to bottom: main branches those on its side (the left side is drawn in reverse); deeper ones all of
 * them (放射 draws some on the other side of their parent)
 */
function column(layout: MindLayout, p: Placed): Placed[] {
  if (p.parent === undefined) return [p];
  const parent = layout.nodes.get(p.parent)!;
  return parent.kids.map((id) => layout.nodes.get(id)!).filter((s) => parent.depth > 0 || s.side === p.side)
    .sort((a, b) => a.y - b.y);
}

/**
 * The node an arrow key goes to, as the map is drawn: outwards to the child nearest the node's line, inwards to its
 * parent, up and down to the sibling above or below on its side. Null where there is none.
 */
export function neighbour(layout: MindLayout, id: string, key: ArrowKey): string | null {
  const p = layout.nodes.get(id);
  if (!p) return null;
  if (key === "ArrowUp" || key === "ArrowDown") {
    const col = column(layout, p);
    const i = col.indexOf(p);
    return col[key === "ArrowUp" ? i - 1 : i + 1]?.id ?? null;
  }
  const way = key === "ArrowRight" ? 1 : -1;
  if (p.side === -way) return p.parent ?? null;
  // outwards (either way from the centre)
  const all = p.kids.map((k) => layout.nodes.get(k)!);
  // 放射 packs a branch's children all around it: outwards from a branch reaches every one of them
  const kids = p.side === way ? all : all.filter((k) => k.side === way);
  if (kids.length === 0) return null;
  const y = middle(p);
  return kids.reduce((best, k) => (Math.abs(middle(k) - y) < Math.abs(middle(best) - y) ? k : best)).id;
}

/** what is selected once `removed` are gone: the next below the first of them, else the one above, else its parent */
export function afterRemoval(layout: MindLayout, removed: readonly string[]): string | null {
  const gone = new Set(removed);
  const first = removed.map((id) => layout.nodes.get(id)).find((p): p is Placed => !!p && !(p.parent && gone.has(p.parent)));
  if (!first) return null;
  const col = column(layout, first).filter((s) => !gone.has(s.id));
  const below = col.find((s) => s.y > first.y);
  const above = [...col].reverse().find((s) => s.y < first.y);
  return below?.id ?? above?.id ?? first.parent ?? null;
}
