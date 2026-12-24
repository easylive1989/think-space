import type { AgentJob } from "@think/shared";
import { t } from "../i18n";

/**
 * What an AI 生成 message wrote on a diagram of nodes and links (a causal loop diagram's variables and links),
 * as the diagram has it now: what to select after it, and the toast's words.
 */
export interface DiagramAgentWrites {
  /** the nodes and links it added that are here, in the order it wrote them */
  added: { nodes: string[]; links: string[] };
  /** the nodes and links it changed (not added) that are here */
  changed: { nodes: string[]; links: string[] };
  /** it changed the diagram's chart element (a loop diagram's: its loops' names) */
  turned: boolean;
  /** how many nodes or links that were here before it it deleted */
  deleted: number;
}

/** what the diagram has now: its nodes, its links (drawn), and its chart element's id */
export interface DiagramHere { nodes: { has(id: string): boolean }; links: { has(id: string): boolean }; chart: string | null }

export function diagramAgentWrites(job: AgentJob, here: DiagramHere): DiagramAgentWrites {
  const ids = new Set<string>();
  const added = new Set<string>();
  for (const c of job.changes) {
    for (const id of c.ids ?? []) ids.add(id);
    for (const id of c.added ?? []) added.add(id);
  }
  const w: DiagramAgentWrites = { added: { nodes: [], links: [] }, changed: { nodes: [], links: [] }, turned: false, deleted: 0 };
  for (const id of ids) {
    const into = added.has(id) ? w.added : w.changed;
    if (here.nodes.has(id)) into.nodes.push(id);
    else if (here.links.has(id)) into.links.push(id);
    else if (id === here.chart) w.turned = true;
    else if (!added.has(id)) w.deleted++;
  }
  return w;
}

/** what is selected after it: the nodes it added, else the links it added, else what it changed */
export function diagramAgentPick(w: DiagramAgentWrites): string[] {
  if (w.added.nodes.length) return w.added.nodes;
  if (w.added.links.length) return w.added.links;
  return [...w.changed.nodes, ...w.changed.links];
}

/**
 * how a diagram counts its nodes and links (3 個變數, 4 條連線, 刪了 2 個變數或連線) and says it changed nothing it can show;
 * `chart`: what a change of its chart element is (a loop diagram's chart keeps its loops' names)
 */
export interface DiagramWords { nodes(n: number): string; links(n: number): string; deleted(n: number): string; none: string; chart: string }

/** the toast's words: AI 加了 3 個變數、4 條連線 */
export function diagramAgentWriteText(w: DiagramAgentWrites, words: DiagramWords): string {
  const counted = (nodes: number, links: number) => [nodes && words.nodes(nodes), links && words.links(links)].filter(Boolean) as string[];
  const added = counted(w.added.nodes.length, w.added.links.length);
  const changed = [...counted(w.changed.nodes.length, w.changed.links.length), ...(w.turned ? [words.chart] : [])];
  const did = [
    added.length && t("diagram.added", { what: added.join(t("ui.listSep")) }),
    changed.length && t("diagram.changed", { what: changed.join(t("ui.listSep")) }),
    w.deleted && words.deleted(w.deleted),
  ].filter(Boolean);
  return did.length ? t("diagram.wrote", { did: did.join(t("ui.comma")) }) : words.none;
}
