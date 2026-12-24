import { articleCardContent, articleCardOf, CARD_LINK_PREFIX, type ElementConflict } from "@think/shared";
import type { SavePlan, StoredVersion } from "./canvas";

/**
 * A 文章卡 (article card, kind "reading") shows an article of the reading area and holds nothing but that article's id:
 * its text is a nameless mention of the article and its customData names the article, whatever a canvas sends; the
 * title and words are looked up as it is drawn, so a rename or an edit never rewrites a card. Its link is always a
 * card's. Refused as conflicts (and with `atomic`, the whole save refused): an article card naming no article.
 * `stored`: the server's state before the save.
 */
export function planArticleCards(
  plan: SavePlan, atomic: boolean | undefined, stored: ReadonlyMap<string, StoredVersion> = new Map(),
): SavePlan {
  if (!plan.upserts.some((u) => u.input.kind === "reading")) return plan;
  const refused: ElementConflict[] = [];
  const upserts: SavePlan["upserts"] = [];
  for (const u of plan.upserts) {
    if (u.input.kind !== "reading") {
      upserts.push(u);
      continue;
    }
    const article = articleCardOf(u.input.data);
    if (!article) {
      const before = stored.get(u.input.id);
      refused.push({ id: u.input.id, version: before?.version ?? 0, deleted: before ? before.deleted : true });
      continue;
    }
    const { text, customData } = articleCardContent(article);
    // its link is a card's, so a canvas draws it as one (never as a web page)
    const data = { ...(u.input.data as Record<string, unknown>), link: `${CARD_LINK_PREFIX}${u.input.id}`, customData };
    upserts.push({ ...u, input: { ...u.input, text, data } });
  }
  if (refused.length === 0) return { ...plan, upserts };
  if (atomic) return { upserts: [], deletes: [], conflicts: [...plan.conflicts, ...refused], versions: {} };
  const versions = { ...plan.versions };
  for (const r of refused) delete versions[r.id];
  return { ...plan, upserts, conflicts: [...plan.conflicts, ...refused], versions };
}
