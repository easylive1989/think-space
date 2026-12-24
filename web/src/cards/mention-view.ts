import { DELETED_SOURCE, type ElementSummary } from "@think/shared";
import type { MentionView } from "./mention-html";
import { t } from "../i18n";

/** how mentions read inside `spaceId`: current names, other spaces named, deleted and private ones marked */
export function summaryView(summaries: Map<string, ElementSummary>, spaceId: string): MentionView {
  return (target, stored) => {
    const s = summaries.get(target);
    if (!s) return { label: stored || "…", className: "mention" };
    if (s.status === "deleted") return { label: t("cards.deletedContent"), className: "mention mention-deleted" };
    if (s.status === "private") return { label: t("cards.privateContent"), className: "mention mention-private" };
    if (s.kind === "space") return { label: s.label, className: "mention mention-space" };
    if (s.kind === "article") return { label: s.label, className: "mention mention-article", ...(s.folderPath ? { title: s.folderPath } : {}) };
    if (s.kind === "book") return { label: s.label, className: "mention mention-book" };
    // a highlight whose book or article is gone reads 已刪除, like anything deleted
    if (s.kind === "highlight") return { label: s.label, className: s.doc || s.label !== DELETED_SOURCE ? "mention mention-highlight" : "mention mention-deleted" };
    // (a card in no board has no space to name)
    return s.spaceId === spaceId || !s.spaceName
      ? { label: s.label, className: "mention" }
      : { label: `${s.label} · ${s.spaceName}`, className: "mention other-space" };
  };
}
