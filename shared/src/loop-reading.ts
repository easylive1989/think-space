import type { DiagramColor } from "./diagram-color";
import { MENTION_RE } from "./links";
import { loopDiagramOf, loopItemsOf, type LoopDiagram, type LoopItem, type LoopSign } from "./loop-diagram";
import { loopsOf, type LoopKind } from "./loop-find";
import type { ElementRecord } from "./model";
import { PREVIEW } from "./space-reading";

/** a variable as reading a loop diagram gives it (AI 生成's read_loopdiagram, the Claude connector's read_space) */
export interface LoopReadingVariable {
  id: string;
  /** what update_loopdiagram is based on */
  version: number;
  /** its words as kept (mentions as [[id|name]]) */
  text: string;
  /** the words were cut (read with full for all of them) */
  truncated?: true;
  color?: DiagramColor;
  /** what its words mention, by id */
  mentions?: string[];
}
/** a link: from its cause to its effect, + (the same way) or − (the other way), and whether it is delayed */
export interface LoopReadingLink { id: string; version: number; from: string; to: string; sign: LoopSign; delay?: true }
/**
 * A loop found from the links (never kept): R1, B1… as numbered on the page, its name and hidden mark (kept on the
 * chart), the variables it passes from the earliest made, and its links in that order (what names it in
 * update_loopdiagram)
 */
export interface LoopReadingLoop {
  label: string; kind: LoopKind; name?: string; hidden?: true; variables: string[]; links: string[];
}

export interface LoopReading {
  /** the diagram's settings: what update_loopdiagram's loops change (null: old data without one) */
  chart: { id: string; version: number } | null;
  variables: LoopReadingVariable[];
  links: LoopReadingLink[];
  loops: LoopReadingLoop[];
  /** more loops than are listed (the page lists as many) */
  more?: true;
  /** how many were not listed (there were too many) */
  omitted?: { variables: number; links: number };
}

type Read = LoopItem & { version: number };

/** the loops a diagram's links make, as reading it gives them, with their names; `more`: more than are listed */
export function loopReadingLoops(d: LoopDiagram<{ id: string; kind?: string; text: string; data: unknown }>): { loops: LoopReadingLoop[]; more?: true } {
  const notes = (d.chart?.data as { loops?: Record<string, { name?: string; hidden?: true }> } | undefined)?.loops ?? {};
  const found = loopsOf(d);
  return {
    loops: found.loops.map((loop): LoopReadingLoop => {
      const note = notes[loop.key];
      return {
        label: loop.label, kind: loop.kind, ...(note?.name ? { name: note.name } : {}), ...(note?.hidden ? { hidden: true as const } : {}),
        variables: [...loop.nodes], links: [...loop.links],
      };
    }),
    ...(found.more ? { more: true as const } : {}),
  };
}

/**
 * A loop diagram as an AI reads it: its variables and links in the order they were made, and the loops they make.
 * `full`: words not cut at PREVIEW; `max`: at most that many variables, and the links any of those is on (a link
 * between two not listed is counted in `omitted`); the loops are all listed. A link not drawn (to a variable not there,
 * a second the same way) is not listed.
 */
export function describeLoopDiagram(
  records: readonly Pick<ElementRecord, "id" | "kind" | "text" | "data" | "version">[],
  o: { full?: boolean; max?: number } = {},
): LoopReading {
  const items = loopItemsOf(records).map((r) => ({ id: r.id, kind: r.kind, text: r.text, data: r.data, version: r.version }) as Read);
  const d = loopDiagramOf<Read>(items);
  const listed = o.max === undefined ? d.nodes : d.nodes.slice(0, o.max);
  const ids = new Set(listed.map((n) => n.id));
  const links = d.links.filter((l) => ids.has(l.data.from) || ids.has(l.data.to));
  const found = loopReadingLoops(d);
  const c = d.chart;
  return {
    chart: c ? { id: c.id, version: c.version } : null,
    variables: listed.map((n): LoopReadingVariable => {
      const text = n.text.replace(/​/g, "");
      const cut = !o.full && text.length > PREVIEW;
      const mentions = [...new Set([...text.matchAll(MENTION_RE)].map((m) => m[1]!))];
      return {
        id: n.id, version: n.version, text: cut ? `${text.slice(0, PREVIEW)}…` : text, ...(cut ? { truncated: true as const } : {}),
        ...(n.data.color ? { color: n.data.color } : {}), ...(mentions.length ? { mentions } : {}),
      };
    }),
    links: links.map((l): LoopReadingLink => ({
      id: l.id, version: l.version, from: l.data.from, to: l.data.to, sign: l.data.sign, ...(l.data.delay ? { delay: true as const } : {}),
    })),
    ...found,
    ...(listed.length < d.nodes.length ? { omitted: { variables: d.nodes.length - listed.length, links: d.links.length - links.length } } : {}),
  };
}
