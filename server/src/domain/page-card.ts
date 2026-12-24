import { CARD_LINK_PREFIX, pageCardContent, pageCardOf, type ElementConflict } from "@think/shared";
import type { SavePlan, StoredVersion } from "./canvas";

/**
 * A 互動頁卡 (page card, kind "page") shows an uploaded HTML page (互動頁): it holds the page's id, the name it shows
 * (its text, escaped, so a search finds it) and maybe an image shown until it is started, whatever a canvas sends.
 * Refused as conflicts (and with `atomic`, the whole save refused): a page card naming no page. Whether the page is
 * there is not checked: a card of one gone says so as it is drawn. `stored`: the server's state before the save.
 */
export function planPageCards(plan: SavePlan, atomic: boolean | undefined, stored: ReadonlyMap<string, StoredVersion> = new Map()): SavePlan {
  if (!plan.upserts.some((u) => u.input.kind === "page")) return plan;
  const refused: ElementConflict[] = [];
  const upserts: SavePlan["upserts"] = [];
  for (const u of plan.upserts) {
    if (u.input.kind !== "page") {
      upserts.push(u);
      continue;
    }
    const card = pageCardOf(u.input.data);
    if (!card) {
      const before = stored.get(u.input.id);
      refused.push({ id: u.input.id, version: before?.version ?? 0, deleted: before ? before.deleted : true });
      continue;
    }
    const { text, customData } = pageCardContent(card);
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
