import { boardCardContent, boardSpaceOf, CARD_LINK_PREFIX, type ElementConflict } from "@think/shared";
import type { SavePlan, StoredVersion } from "./canvas";

/**
 * A 白板卡 (board card, kind "board") shows another space and holds nothing but that space's id: its text is a
 * nameless mention of the space and its customData names the space, whatever a canvas sends; the name and cover are
 * looked up as it is drawn, so a rename never rewrites a card. Refused as conflicts (and with `atomic`, the whole save
 * refused): its link is always a card's. Refused: a board card naming no space, or the space it is in. `stored`: the server's state before the save.
 */
export function planBoardCards(
  plan: SavePlan, atomic: boolean | undefined, spaceId: string, stored: ReadonlyMap<string, StoredVersion> = new Map(),
): SavePlan {
  if (!plan.upserts.some((u) => u.input.kind === "board")) return plan;
  const refused: ElementConflict[] = [];
  const upserts: SavePlan["upserts"] = [];
  for (const u of plan.upserts) {
    if (u.input.kind !== "board") {
      upserts.push(u);
      continue;
    }
    const space = boardSpaceOf(u.input.data);
    if (!space || space === spaceId) {
      const before = stored.get(u.input.id);
      refused.push({ id: u.input.id, version: before?.version ?? 0, deleted: before ? before.deleted : true });
      continue;
    }
    const { text, customData } = boardCardContent(space);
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
