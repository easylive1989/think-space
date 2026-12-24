import type { CardPlacement } from "@think/shared";

/**
 * For each shared card in this space (by its element id here), its copies in other spaces the viewer can see.
 * Badges subscribe to their own card, so a change re-renders one badge, never every card (P1).
 */
export interface SharedCards {
  get(id: string): CardPlacement[] | undefined;
  /** undefined or empty: the card is in this space only */
  set(id: string, placements: CardPlacement[] | undefined): void;
  subscribe(fn: () => void): () => void;
}

export function createSharedCards(initial: Record<string, CardPlacement[]>): SharedCards {
  const byId = new Map(Object.entries(initial).filter(([, p]) => p.length > 0));
  const listeners = new Set<() => void>();
  return {
    get: (id) => byId.get(id),
    set(id, placements) {
      if (placements && placements.length > 0) byId.set(id, placements);
      else if (!byId.delete(id)) return;
      for (const l of listeners) l();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}
