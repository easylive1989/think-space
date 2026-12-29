import {
  loopDiagramOf, loopItemsOf, MENTION_RE, type ElementRecord, type FoundLoop, type LoopDiagram, type LoopItem,
  type LoopLinkData,
} from "@think/shared";
import { createElementDoc, plainItem, type ElementDoc, type Local } from "../diagram/element-doc";
import { mergeRemote as mergeItems, type RemoteMerge } from "../diagram/remote";
import { t } from "../i18n";
import type { QueueAdapter } from "../save/element-queue";

/**
 * A causal loop diagram as this tab has it (diagram/element-doc.ts): its variables, links and chart (deleted ones too,
 * for the save queue), each with this tab's version of it, and what 復原 and 重做 undo and redo; `diagram()` is the
 * diagram as drawn (docs/superpowers/specs/2026-11-26-loop-diagram-design.md 5).
 */
export type LocalItem = Local<LoopItem>;
export type LocalDiagram = LoopDiagram<LocalItem>;
type LocalLink = LocalItem & { data: LoopLinkData };

export interface LoopDoc extends ElementDoc<LoopItem, LocalDiagram> {
  diagram(): LocalDiagram;
}

export function createLoopDoc(initial: readonly LoopItem[]): LoopDoc {
  const doc = createElementDoc<LoopItem, LocalDiagram>(initial.map(plainItem), (live) => loopDiagramOf(live));
  return { ...doc, diagram: doc.structure };
}

/** a causal loop diagram brought up to the server's (diagram/remote.ts): its elements among what the server has */
export function mergeLoop(o: {
  local: readonly LocalItem[]; server: readonly ElementRecord[]; knownVersion: (id: string) => number | undefined;
  isUnsaved: (id: string) => boolean; holds?: (id: string) => boolean; editing?: string | null;
}): RemoteMerge<LoopItem> {
  return mergeItems<LoopItem>({ ...o, server: loopItemsOf(o.server), plain: plainItem });
}

/** a variable's words as one short line (mentions by their names) */
export const shortText = (text: string, max = 20) => {
  const line = text.replace(MENTION_RE, "$2").replace(/​/g, "").replace(/\s+/g, " ").trim();
  return [...line].length > max ? `${[...line].slice(0, max).join("")}…` : line;
};
/** a variable's name as drawn in a list and said (an empty one: （空白）) */
const varName = (v: { text: string } | undefined, max = 40) => (v && shortText(v.text, max)) || t("loop.blank");

/** a sign as drawn: ＋ or − */
export const SIGN_MARKS = { "+": t("diagram.plus"), "-": "−" } as const;

/** what a screen reader says of each variable and link */
export function describeDiagram(d: LocalDiagram): Map<string, string> {
  const out = new Map<string, string>();
  const name = (id: string) => varName(d.byId.get(id));
  const said = (l: LocalLink) => t(l.data.delay ? "loop.saidLinkDelayed" : "loop.saidLink", { sign: SIGN_MARKS[l.data.sign], to: name(l.data.to) });
  for (const v of d.nodes) {
    const outs = (d.outOf.get(v.id) ?? []).map(said);
    out.set(v.id, outs.length ? t("loop.saidVariable", { name: name(v.id), links: outs.join(t("loop.saidSep")) }) : name(v.id));
  }
  for (const l of d.links) out.set(l.id, `${name(l.data.from)} ${said(l)}`);
  return out;
}

/** a loop's way round, its variables by name: 閱讀量 → 想法 → 寫作 → 閱讀量 */
export const loopPath = (d: LocalDiagram, loop: FoundLoop, max = 12) =>
  [...loop.nodes, loop.nodes[0]!].map((id) => varName(d.byId.get(id), max)).join(" → ");

export const loopAdapter: QueueAdapter<LocalItem> = {
  id: (n) => n.id,
  version: (n) => n.v,
  deleted: (n) => !!n.deleted,
  ready: () => true,
  toInput: (n) => ({ id: n.id, kind: n.kind, text: n.text, data: n.data }),
  name: (n) => {
    if (n.kind === "chart") return t("loop.savedNames");
    if (n.kind === "link") return t("loop.savedLink");
    const words = shortText(n.text);
    return words ? t("loop.savedVariable", { words }) : undefined;
  },
};
