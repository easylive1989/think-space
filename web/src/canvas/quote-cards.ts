import type { HighlightColor } from "@think/shared";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { cardData } from "./element-mapping";

/** a highlight's colour as a sticky note's, for a copy of its card that becomes one */
const STICKY_OF_HIGHLIGHT: Record<HighlightColor, string> = {
  yellow: "#fff3a3", green: "#caffbf", blue: "#a0c4ff", pink: "#ffc6ff",
};

/**
 * The highlights' cards the server made in this space (by element id), and the highlight each shows. Only the server
 * makes them (a highlight put into a space), so a card of a highlight that is not here was copied on this canvas.
 */
export interface QuoteCards {
  highlightOf(id: string): string | undefined;
  add(id: string, highlightId: string): void;
}

export function createQuoteCards(initial: Record<string, string>): QuoteCards {
  const byId = new Map(Object.entries(initial));
  return {
    highlightOf: (id) => byId.get(id),
    add(id, highlightId) { byId.set(id, highlightId); },
  };
}

/**
 * A highlight's card copied on this canvas (pasted, duplicated, Alt-dragged) becomes a sticky note saying the same,
 * in the highlight's colour: to show a highlight in a space it is put in from its own list. null when there is none.
 */
export function copiedQuotesAsStickies(scene: readonly ExcalidrawElement[], known: QuoteCards): ExcalidrawElement[] | null {
  // (run on every change of the canvas: most have none, found without a new scene)
  const copied = (el: ExcalidrawElement) => el.type === "embeddable" && !el.isDeleted
    && (el.customData as { kind?: unknown } | undefined)?.kind === "quote" && !known.highlightOf(el.id);
  if (!scene.some(copied)) return null;
  return scene.map((el) => {
    const card = copied(el) ? cardData(el) : null;
    if (card?.kind !== "quote") return el;
    return {
      ...el, strokeColor: "#bbbbbb", backgroundColor: STICKY_OF_HIGHLIGHT[card.color], customData: { kind: "sticky", text: card.text },
      version: el.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now(),
    } as ExcalidrawElement;
  });
}
