import { loopDiagramOf, loopItemsOf } from "./loop-diagram";
import { loopsOf } from "./loop-find";
import { articleCardOf, boardSpaceOf, pageCardOf, plainSticky } from "./elements";
import { cardTitle, MENTION_RE, type CardPlacement } from "./links";
import { highlightColor, type ElementRecord } from "./model";
import { colorName } from "./native-elements";

/* reading a space as an AI does (think read, the Claude connector's read_space): what each element is, where, and what it says */

/** a position or size to a tenth, as reading a space gives it */
export const round = (n: unknown) => (typeof n === "number" ? Math.round(n * 10) / 10 : n);
/** how much of a long text reading a space gives unless asked for all of it */
export const PREVIEW = 200;

/** one copy of a shared card, as reading a space lists it */
export const placementRow = (p: CardPlacement) => ({ spaceId: p.spaceId, space: p.spaceName, id: p.id });

/**
 * what an AI needs to understand a space and find room in it, without Excalidraw's internals; alsoIn: a shared
 * card's copies in other spaces (its text and look are the same everywhere, so editing it here changes them too)
 */
export function describeElement(r: ElementRecord, full: boolean, alsoIn?: CardPlacement[], label?: string) {
  const d = r.data as Record<string, any>;
  const text = (t: string) => (full || t.length <= PREVIEW ? { text: t } : { text: `${t.slice(0, PREVIEW)}…`, truncated: true });
  const mentions = [...new Set([...r.text.matchAll(MENTION_RE)].map((m) => m[1]!))];
  // a diagram's elements have no place of their own (the diagram is laid out as it is drawn)
  // a causal loop diagram's variable, its words; a link, its ends, sign and delay (its loops: describeElements)
  if (r.kind === "node" && d.type === "loop") return { kind: "node", id: r.id, ...text(r.text), ...(d.color ? { color: d.color } : {}), mentions };
  if (r.kind === "link" && d.type === "loop") return { kind: "link", id: r.id, from: d.from, to: d.to, sign: d.sign, ...(d.delay ? { delay: true } : {}) };
  if (r.kind === "chart" && d.type === "loop") return { kind: "chart", id: r.id };
  // a mind map's node, its words and what it hangs from
  if (r.kind === "node") return { kind: "node", id: r.id, ...text(r.text), parent: typeof d.parent === "string" ? d.parent : null, mentions };
  if (r.kind === "link" || r.kind === "chart") return { kind: r.kind, id: r.id };
  const box = { x: round(d.x), y: round(d.y), width: round(d.width), height: round(d.height) };
  const common = { id: r.id, ...box, frameId: d.frameId ?? null };
  const shared = r.cardId && alsoIn?.length ? { shared: { cardId: r.cardId, alsoIn: alsoIn.map(placementRow) } } : {};
  switch (r.kind) {
    case "sticky": return { kind: "sticky", ...common, ...(cardTitle(r) ? { title: cardTitle(r) } : {}), ...text(r.text), color: plainSticky(d).backgroundColor, mentions, ...shared };
    case "frame": return { kind: "frame", ...common, text: r.text };
    case "image": return { kind: "image", ...common, title: r.text, fileId: d.fileId };
    case "embed": return { kind: "embed", ...common, title: String(d.customData?.title ?? ""), url: d.link, ...shared };
    // a highlight's card: what it says is its highlight's, changed on the website; the same highlight shows in alsoIn
    case "quote": return {
      kind: "quote", ...common, ...text(r.text), color: highlightColor(d.customData?.color), mentions,
      ...(r.cardId ? { highlight: { id: r.cardId, ...(alsoIn?.length ? { alsoIn: alsoIn.map(placementRow) } : {}) } } : {}),
    };
    // a board card (白板卡): another space, by its id; its name and cover are that space's
    case "board": return { kind: "board", ...common, space: boardSpaceOf(d) ?? null };
    // an article card (文章卡): an article in the reading area, by its id; its title and words are that article's
    case "reading": return { kind: "reading", ...common, article: articleCardOf(d) ?? null };
    // a page card (互動頁卡): an uploaded HTML page, by its id, and the name it shows
    case "page": {
      const card = pageCardOf(d);
      return { kind: "page", ...common, page: card?.page ?? null, title: card?.title ?? "", ...(card?.cover ? { cover: card.cover } : {}) };
    }
    default: {
      const stroke = colorName(d.strokeColor, "stroke");
      const fill = colorName(d.backgroundColor, "fill");
      const look = { ...(stroke ? { stroke } : {}), ...(fill && d.type !== "text" && d.type !== "arrow" && d.type !== "line" && d.type !== "freedraw" ? { fill } : {}) };
      const said = label !== undefined ? { label } : {};
      // a line or an arrow by its points on the space
      const points = (d.type === "arrow" || d.type === "line") && Array.isArray(d.points)
        ? { points: (d.points as [number, number][]).map(([px, py]) => [round(d.x + px), round(d.y + py)]) } : {};
      if (d.type === "arrow") {
        const arrowhead = d.startArrowhead ? "both" : d.endArrowhead ? "end" : "none";
        return {
          kind: "arrow", ...common, from: d.startBinding?.elementId ?? null, to: d.endBinding?.elementId ?? null,
          ...(d.startBinding || d.endBinding ? {} : { ...points, arrowhead }), ...said, ...look,
        };
      }
      return {
        // free text as it was written: the canvas saves it wrapped to its width
        kind: "shape", ...common, shapeType: d.type, ...(r.text ? { text: d.type === "text" && typeof d.originalText === "string" ? d.originalText : r.text } : {}),
        ...said, ...points, ...look,
        // the outermost group: what came from one item of the library (素材庫) is one group
        ...(Array.isArray(d.groupIds) && d.groupIds.length > 0 ? { group: d.groupIds.at(-1) } : {}),
      };
    }
  }
}

/**
 * A space's elements as reading it gives them: the words bound in a shape or on an arrow are its `label`, not an
 * element of their own; sharedCards: each shared card's copies in other spaces
 */
export function describeElements(records: ElementRecord[], full: boolean, sharedCards?: Record<string, CardPlacement[]>) {
  const ids = new Set(records.map((r) => r.id));
  const labels = new Map<string, string>();
  const bound = new Set<string>();
  for (const r of records) {
    const d = r.data as Record<string, any>;
    if (d.type === "text" && typeof d.containerId === "string" && ids.has(d.containerId)) {
      labels.set(d.containerId, typeof d.originalText === "string" ? d.originalText : r.text);
      bound.add(r.id);
    }
  }
  const rows = records.filter((r) => !bound.has(r.id)).map((r) => describeElement(r, full, sharedCards?.[r.id], labels.get(r.id)));
  // a causal loop diagram's chart: the loops found in its links, with the names given them
  const loopChart = records.find((r) => r.kind === "chart" && (r.data as { type?: unknown } | null)?.type === "loop");
  if (!loopChart) return rows;
  const loops = loopsRead(records);
  return rows.map((row) => (row.id === loopChart.id ? { ...row, ...loops } : row));
}

/** a causal loop diagram's loops as reading it gives them: R1 or B1, its name, its mark hidden, its variables in turn */
function loopsRead(records: ElementRecord[]) {
  const d = loopDiagramOf(loopItemsOf(records));
  const notes = d.chart?.data.loops ?? {};
  const found = loopsOf(d);
  return {
    loops: found.loops.map((l) => ({
      label: l.label, kind: l.kind, ...(notes[l.key]?.name ? { name: notes[l.key]!.name } : {}), ...(notes[l.key]?.hidden ? { hidden: true } : {}), nodes: l.nodes,
    })),
    ...(found.more ? { more: true } : {}),
  };
}

export function spaceBounds(records: ElementRecord[]) {
  records = records.filter((r) => r.kind !== "node" && r.kind !== "link" && r.kind !== "chart");
  if (records.length === 0) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of records) {
    const d = r.data as { x: number; y: number; width: number; height: number };
    x0 = Math.min(x0, d.x); y0 = Math.min(y0, d.y);
    x1 = Math.max(x1, d.x + d.width); y1 = Math.max(y1, d.y + d.height);
  }
  return { x: round(x0), y: round(y0), width: round(x1 - x0), height: round(y1 - y0) };
}

