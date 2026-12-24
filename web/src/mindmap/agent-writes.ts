import type { AgentJob } from "@think/shared";
import { t } from "../i18n";

/** what an AI 生成 message wrote on a mind map, as the map has it now */
export interface AgentWrites {
  /** the nodes it added that are here, in the order it wrote them (a branch before its children) */
  added: string[];
  /** the nodes it changed (not added) that are here */
  changed: string[];
  /** how many nodes that were here before it it deleted */
  deleted: number;
}

export function agentWrites(job: AgentJob, here: (id: string) => boolean): AgentWrites {
  const ids = new Set<string>();
  const added = new Set<string>();
  for (const c of job.changes) {
    for (const id of c.ids ?? []) ids.add(id);
    for (const id of c.added ?? []) added.add(id);
  }
  return {
    added: [...added].filter(here),
    changed: [...ids].filter((id) => !added.has(id) && here(id)),
    deleted: [...ids].filter((id) => !added.has(id) && !here(id)).length,
  };
}

/** the toast's words: AI 加了 2 個、改了 1 個節點 */
export function agentWriteText(w: AgentWrites): string {
  const did = [w.added.length && t("mind.added", { n: w.added.length }), w.changed.length && t("mind.changed", { n: w.changed.length }), w.deleted && t("mind.deleted", { n: w.deleted })]
    .filter(Boolean).join(t("ui.listSep"));
  return did ? t("mind.wrote", { did }) : t("mind.wroteNone");
}
