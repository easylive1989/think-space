import { quoteCardContent, type ElementConflict } from "@think/shared";
import type { SavePlan, StoredVersion } from "./canvas";
import type { CardCopy, CopyUpdate } from "./shared-card";
import type { Highlight } from "./highlight";

/**
 * A highlight's cards (kind "quote"): one per space at most, each with the highlight's id as its card id. A card shows
 * its highlight and nothing else, so a canvas decides only where its card sits (place, size, angle, z-order, frame,
 * group); its text and look are always the highlight's. Cards are made by the server alone (put into a space): a copy
 * made on a canvas (pasted, duplicated) becomes a sticky note there before it is ever saved.
 */

/** a live highlight as its cards show it: `label` names its source on them */
export interface QuoteCardSource { highlight: Highlight; label: string }

/** the element as a card of this highlight: the canvas's drawing, with the highlight's text and look */
function asQuoteCard<T extends { kind: string; text: string; data: unknown }>(el: T, source: QuoteCardSource): T {
  const { text, customData } = quoteCardContent(source.highlight, source.label);
  return { ...el, kind: "quote", text, data: { ...(el.data as Record<string, unknown>), customData } };
}

/** the highlight a new card names (QuoteCardData.highlight: one SpaceDraft.addHighlight made) */
export const highlightNamed = (el: { data: unknown }): string | undefined => {
  const named = ((el.data as { customData?: { highlight?: unknown } } | null)?.customData)?.highlight;
  return typeof named === "string" && named !== "" ? named : undefined;
};

/** a save's plan, with the new cards it makes of highlights: each element's id and its highlight's (its card id) */
export type QuotePlan = SavePlan & { newCards?: { id: string; cardId: string }[] };

/**
 * The plan's writes to quote cards, made the highlight's (asQuoteCard). A new quote card is taken when it names a live
 * highlight (QuoteCardData.highlight: the CLI's and the connector's, SpaceDraft.addHighlight) that the space does not
 * show yet: it becomes that highlight's card (`newCards`). Refused as conflicts (and with `atomic`, the whole save
 * refused):
 * - a quote card the server never made that names no highlight, or one that is gone, or one the space already shows;
 * - a card of a highlight that is gone (`highlights` has the live ones, by id);
 * - a quote card written as any other kind, or the other way round;
 * - a card brought back (an undo) into a space that shows its highlight on another card by now (`liveCopies`: the
 *   live cards of those highlights, before the save), unless the same save removes that one.
 * `stored`: the server's state before the save; `spaceId`: the space saved.
 */
export function planQuoteCards(
  plan: SavePlan, atomic: boolean | undefined, stored: ReadonlyMap<string, StoredVersion>,
  highlights: ReadonlyMap<string, QuoteCardSource>, liveCopies: readonly { id: string; spaceId: string; cardId: string }[], spaceId?: string,
): QuotePlan {
  const deleted = new Set(plan.deletes.map((d) => d.id));
  const refused: ElementConflict[] = [];
  const upserts: SavePlan["upserts"] = [];
  const newCards: { id: string; cardId: string }[] = [];
  for (const u of plan.upserts) {
    const before = stored.get(u.input.id);
    const wasQuote = before?.kind === "quote";
    if (u.input.kind !== "quote" && !wasQuote) {
      upserts.push(u);
      continue;
    }
    if (!before && u.input.kind === "quote") {
      const named = highlightNamed(u.input);
      const source = named ? highlights.get(named) : undefined;
      const shown = !!named && (newCards.some((c) => c.cardId === named)
        || liveCopies.some((c) => c.cardId === named && c.spaceId === spaceId && !deleted.has(c.id)));
      if (source && !shown && spaceId !== undefined) {
        upserts.push({ ...u, input: asQuoteCard(u.input, source) });
        newCards.push({ id: u.input.id, cardId: named! });
      } else refused.push({ id: u.input.id, version: 0, deleted: true });
      continue;
    }
    const source = before?.cardId ? highlights.get(before.cardId) : undefined;
    const taken = before?.deleted && liveCopies.some((c) =>
      c.cardId === before.cardId && c.spaceId === before.spaceId && c.id !== u.input.id && !deleted.has(c.id));
    if (u.input.kind !== "quote" || !wasQuote || !source || taken) {
      refused.push({ id: u.input.id, version: before?.version ?? 0, deleted: before ? before.deleted : true });
      continue;
    }
    upserts.push({ ...u, input: asQuoteCard(u.input, source) });
  }
  if (refused.length === 0) return { ...plan, upserts, ...(newCards.length ? { newCards } : {}) };
  if (atomic) return { upserts: [], deletes: [], conflicts: [...plan.conflicts, ...refused], versions: {} };
  const versions = { ...plan.versions };
  for (const r of refused) delete versions[r.id];
  return { ...plan, upserts, conflicts: [...plan.conflicts, ...refused], versions, ...(newCards.length ? { newCards } : {}) };
}

/**
 * Every card of a highlight (live or deleted: restoring an old card, an undo, is then refused as a conflict) that does
 * not show it as it is now, rewritten to: same place, its next version, and a new version of its drawing, so an open
 * canvas takes it in. `copies`: the highlight's cards as stored.
 */
export function planQuoteCardRewrites(copies: readonly CardCopy[], source: QuoteCardSource, now: number): CopyUpdate[] {
  return copies.flatMap((copy) => {
    const card = asQuoteCard(copy, source);
    if (card.text === copy.text && sameData(card.data, copy.data)) return [];
    const d = card.data as Record<string, unknown>;
    const drawn = typeof d.version === "number" ? d.version : 0;
    return [{
      id: copy.id, spaceId: copy.spaceId, deleted: copy.deleted, version: copy.version + 1,
      input: { id: copy.id, kind: "quote", text: card.text, data: { ...d, version: drawn + 1, updated: now } },
    }];
  });
}

const sameData = (a: unknown, b: unknown) =>
  JSON.stringify((a as { customData?: unknown }).customData) === JSON.stringify((b as { customData?: unknown }).customData);
