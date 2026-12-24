import { canShare, sameSharedContent, withSharedCardContent, type CardPlacement, type ElementInput, type ElementKind } from "@think/shared";
import type { SavePlan, StoredVersion } from "./canvas";
import { DomainError } from "./errors";
import { canSeeSpace, type Viewer } from "./viewer";

/**
 * A shared card: one card shown in several spaces. Each space has its own copy (an element with its own id, place,
 * size and z-order); the copies share a card id, and a write to one copy's text or look is made to every other
 * copy in the same transaction. The card id is the id of the element the card was first shared from.
 */

/** one copy of a shared card as stored, live or deleted */
export interface CardCopy extends ElementInput {
  spaceId: string;
  version: number;
  deleted: boolean;
  cardId: string;
}

/** a copy rewritten because another copy's text or look changed */
export interface CopyUpdate {
  id: string;
  spaceId: string;
  /** the copy with the new text and look, still where it was */
  input: ElementInput;
  version: number;
  /** a deleted copy changes too, so restoring an old copy (undo) is refused as a conflict instead of bringing back old text */
  deleted: boolean;
}

/**
 * What the plan's writes change in the other copies of their cards: every copy, live or deleted, gets the written
 * copy's text and look at its next version, unless it reads the same already. A write that changed only where its
 * copy sits, or turned it into another kind of element, changes nothing elsewhere. `stored`: the server's state before the save (with each element's card);
 * `copies`: every copy of those cards, before the save.
 */
export function planCopyUpdates(
  plan: SavePlan, stored: ReadonlyMap<string, StoredVersion>, copies: readonly CardCopy[],
): CopyUpdate[] {
  const byCard = new Map<string, CardCopy[]>();
  for (const c of copies) byCard.set(c.cardId, [...(byCard.get(c.cardId) ?? []), c]);
  const written = new Set(plan.upserts.map((u) => u.input.id));
  const updates = new Map<string, CopyUpdate>();
  for (const { input } of plan.upserts) {
    const cardId = stored.get(input.id)?.cardId;
    if (!cardId) continue;
    const members = byCard.get(cardId) ?? [];
    const before = members.find((c) => c.id === input.id);
    // written as something that is not that card any more (Excalidraw's link editor can do that): nothing to pass on
    if (!canShare(input.kind) || (before && before.kind !== input.kind)) continue;
    if (before && sameSharedContent(before, input)) continue;
    for (const copy of members) {
      // a copy turned into another kind of element keeps its own content
      if (written.has(copy.id) || copy.kind !== input.kind) continue;
      // a later write in the batch decides over an earlier one, as it would one at a time
      if (sameSharedContent(copy, input)) {
        updates.delete(copy.id);
        continue;
      }
      updates.set(copy.id, {
        id: copy.id, spaceId: copy.spaceId, deleted: copy.deleted, version: copy.version + 1,
        input: withSharedCardContent(copy, input),
      });
    }
  }
  return [...updates.values()];
}

/**
 * A deleted copy brought back (an undo) into a space that has another live copy of its card by now (the card was put
 * there again meanwhile) comes back on its own, out of the card: a space shows a card at most once. `liveCopies`: the
 * live copies of the written elements' cards, before the save. Returns the ids that leave their card.
 */
export function copiesLeavingOnRestore(
  plan: SavePlan, stored: ReadonlyMap<string, StoredVersion>, liveCopies: readonly { id: string; spaceId: string; cardId: string }[],
): string[] {
  // a copy the same save deletes does not hold the space (an undo can delete one and bring back another at once)
  const deleted = new Set(plan.deletes.map((d) => d.id));
  return plan.upserts.flatMap(({ input }) => {
    const before = stored.get(input.id);
    if (!before?.deleted || !before.cardId) return [];
    const taken = liveCopies.some((c) =>
      c.cardId === before.cardId && c.spaceId === before.spaceId && c.id !== input.id && !deleted.has(c.id));
    return taken ? [input.id] : [];
  });
}

/** the spaces whose canvas shows a rewritten copy: each is told its cards changed */
export const spacesShowingUpdates = (updates: readonly CopyUpdate[]): string[] =>
  [...new Set(updates.filter((u) => !u.deleted).map((u) => u.spaceId))];

/** the element a card is put into another space from */
export interface PlacementSource {
  id: string;
  spaceId: string;
  kind: ElementKind;
  deleted: boolean;
  cardId?: string;
}

export interface Placement {
  /** the card the new copy belongs to */
  cardId: string;
  /** the source was in one space only until now: it becomes the card's first copy */
  sourceJoins: boolean;
}

/**
 * Putting a card into another space: only a live sticky note can be (not an embed, since 2026-12-10), and a space shows a card at most once (a
 * deleted copy does not count). `copies`: every copy of the source's card; none when it has no card yet. A new card
 * gets a new id (newCardId), never its first element's: that element may leave the card and start another one later.
 * Throws DomainError "card_not_found" or "already_in_space".
 */
export function planPlacement(
  source: PlacementSource | undefined, copies: readonly CardCopy[], spaceId: string, newCardId: () => string,
): Placement {
  if (!source || source.deleted || !canShare(source.kind)) throw new DomainError("card_not_found");
  if (source.spaceId === spaceId || copies.some((c) => !c.deleted && c.spaceId === spaceId)) throw new DomainError("already_in_space");
  return source.cardId ? { cardId: source.cardId, sourceJoins: false } : { cardId: newCardId(), sourceJoins: true };
}

/**
 * Making a space's copy its own again: it leaves the card, keeping its text. When only one live copy would be left,
 * that one leaves too, so a card is never shared with nobody. Returns the elements that leave the card (none when the
 * element was not shared). `copies`: every copy of its card. Throws DomainError "card_not_found" when the element is
 * missing, deleted, not in this space, or a highlight's card.
 */
export function planUnshare(
  element: { id: string; spaceId: string; deleted: boolean; cardId?: string; kind?: ElementKind } | undefined,
  spaceId: string, copies: readonly CardCopy[],
): string[] {
  // a highlight's card shows its highlight and nothing else: it cannot go its own way
  if (!element || element.deleted || element.spaceId !== spaceId || element.kind === "quote") throw new DomainError("card_not_found");
  if (!element.cardId) return [];
  const others = copies.filter((c) => c.id !== element.id && !c.deleted);
  return others.length === 1 ? [element.id, others[0]!.id] : [element.id];
}

/**
 * A mention of a deleted copy of a shared card reads as the card's first live copy, so the card still opens after
 * the copy it was mentioned by was removed. Only to the owner: a visitor sees no space at all.
 * `liveCopies`: the card's live copies, the first one made first.
 */
export function copyInPlaceOf<T>(viewer: Viewer, liveCopies: readonly T[]): T | undefined {
  return canSeeSpace(viewer) ? liveCopies[0] : undefined;
}

/**
 * A visitor is never told which card an element is a copy of: the copy it was first shared from may be in a space
 * they cannot see. (Where else a card is shows in placements, which only name spaces the viewer can see.)
 */
export function elementSeenBy<T extends { id: string; cardId?: string }>(viewer: Viewer, el: T): T {
  if (viewer === "owner" || el.cardId === undefined) return el;
  const { cardId: _card, ...rest } = el;
  return rest as T;
}

export interface Revisions { revision: number; cardRevision: number }

/**
 * The owner keeps a space's own changes (revision) apart from its shared cards rewritten in other spaces
 * (cardRevision), so their open canvases bring those cards up to date by themselves. A visitor gets the two as one
 * revision: a card rewritten from a space they cannot see must look like any other change to this one.
 */
export const revisionsSeenBy = (viewer: Viewer, r: Revisions): Revisions =>
  viewer === "owner" ? r : { revision: r.revision + r.cardRevision, cardRevision: 0 };

/**
 * A visitor is sent one canvas, not the rest of the site: where else its shared cards are, public spaces too, is
 * never listed for them. `elsewhere` is only worked out for the owner.
 */
export const sharedCardsSeenBy = <T>(viewer: Viewer, elsewhere: () => Record<string, T>): Record<string, T> =>
  viewer === "owner" ? elsewhere() : {};

/**
 * The copies of a shared card a mention of it names (`visible`: those the viewer can see). A visitor is told only the
 * copy standing in for a deleted one they mentioned (`standIn`), the copy the mention opens; else none
 * (see sharedCardsSeenBy).
 */
export function placementsSeenBy(viewer: Viewer, visible: () => CardPlacement[], standIn?: CardPlacement): CardPlacement[] {
  if (viewer === "owner") return visible();
  return standIn ? [standIn] : [];
}
