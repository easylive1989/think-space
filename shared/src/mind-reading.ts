import { MENTION_RE } from "./links";
import { mindNodesOf, mindTree, type MindColor, type MindLayoutKind, type MindNode } from "./mind-map";
import type { ElementRecord } from "./model";
import { PREVIEW } from "./space-reading";

/** a node as reading a mind map gives it (AI 生成's read_mindmap, the Claude connector's read_space) */
export interface MindReadingNode {
  id: string;
  /** what update_nodes / update_mindmap are based on */
  version: number;
  text: string;
  /** the words were cut (read with full for all of them) */
  truncated?: true;
  /** what its words mention, by id */
  mentions?: string[];
  color?: MindColor;
  folded?: true;
  layout?: MindLayoutKind;
  children?: MindReadingNode[];
  /** nodes under it not listed (there were too many) */
  more?: number;
}

export interface MindReading { root: MindReadingNode; omitted?: number }

type Read = MindNode & { version: number };

/**
 * A mind map as an AI reads it: one nested tree as drawn (children in order, a node whose parent is gone under the
 * centre), folded branches listed too. `full`: words not cut at PREVIEW; `from`: only that branch; `max`: at most that
 * many nodes, the upper levels first, each node saying how many under it are not listed. Null when there is no node
 * (or no `from`).
 */
export function describeMindMap(
  records: readonly Pick<ElementRecord, "id" | "kind" | "text" | "data" | "version">[],
  o: { full?: boolean; from?: string; max?: number } = {},
): MindReading | null {
  const tree = mindTree<Read>(mindNodesOf(records).map((r) => ({ id: r.id, text: r.text, data: r.data, version: r.version })));
  if (!tree) return null;
  const top = o.from === undefined ? tree.root : tree.byId.get(o.from);
  if (!top) return null;
  const kids = (id: string) => tree.childrenOf.get(id) ?? [];

  // the nodes listed: level by level from the top, up to max
  const listed = new Set<string>();
  const queue: Read[] = [top];
  let total = 0;
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i]!;
    total++;
    if (o.max === undefined || listed.size < o.max) listed.add(n.id);
    queue.push(...kids(n.id));
  }
  const below = new Map<string, number>();
  const count = (n: Read): number => {
    let c = 0;
    for (const k of kids(n.id)) c += 1 + count(k);
    below.set(n.id, c);
    return c;
  };
  if (listed.size < total) count(top);

  const row = (n: Read): MindReadingNode => {
    const cut = !o.full && n.text.length > PREVIEW;
    const mentions = [...new Set([...n.text.matchAll(MENTION_RE)].map((m) => m[1]!))];
    const shown = kids(n.id).filter((k) => listed.has(k.id));
    const hidden = kids(n.id).filter((k) => !listed.has(k.id)).reduce((s, k) => s + 1 + below.get(k.id)!, 0);
    return {
      id: n.id, version: n.version, text: cut ? `${n.text.slice(0, PREVIEW)}…` : n.text, ...(cut ? { truncated: true as const } : {}),
      ...(mentions.length ? { mentions } : {}),
      ...(n.data.color ? { color: n.data.color } : {}), ...(n.data.folded ? { folded: true as const } : {}), ...(n.data.layout ? { layout: n.data.layout } : {}),
      ...(shown.length ? { children: shown.map(row) } : {}), ...(hidden ? { more: hidden } : {}),
    };
  };
  return { root: row(top), ...(listed.size < total ? { omitted: total - listed.size } : {}) };
}
