import { mentionsAsNames, type CardPlacement, type HighlightSummary } from "./links";
import { colorsAsText } from "./text-color";

/** what the card wall (/cards) can be narrowed to; highlights in no space are only under "all" */
export const CARD_WALL_KINDS = ["all", "sticky", "quote"] as const;
export type CardWallKind = (typeof CARD_WALL_KINDS)[number];

/** what a card on the wall is drawn from: its look, without the rest of its Excalidraw data */
export interface WallCardLook {
  backgroundColor?: string;
  customData?: Record<string, unknown>;
}

/**
 * One card of the owner's, on the wall: a card in one or more spaces (board cards, 白板卡, and embeds are not on it) (its copies merged, the latest edited first), or a
 * highlight in none
 */
export type WallCard =
  | {
    kind: "sticky" | "quote"; id: string; text: string; look: WallCardLook; editedAt: number; placements: CardPlacement[];
    /** the copy last edited, and its version: what an edit or a delete on the wall is based on */
    elementId: string; version: number;
  }
  | { kind: "highlight"; id: string; editedAt: number; summary: HighlightSummary };

export interface CardWallPage {
  cards: WallCard[];
  /** pass as `before` for the next page; null when there is none */
  next: string | null;
}

/** the longest search the wall takes (characters) */
export const CARD_SEARCH_MAX = 200;

/** text as the wall's search compares it: full-width letters and digits as half-width, any case as lower */
const folded = (text: string) => text.normalize("NFKC").toLowerCase();

/** the words of a search on the wall, each to be found in a card; none when it is blank */
export const cardSearchWords = (query: string): string[] => folded(query).split(/\s+/).filter(Boolean);

/**
 * Whether a card's text is one a search is for: every word in it as it shows, a mention by its name and a coloured
 * word by its text (not the id, the colour's name or the marks around them)
 */
export function cardTextMatches(text: string, words: string[]): boolean {
  if (words.length === 0) return true;
  const shown = folded(mentionsAsNames(colorsAsText(text)));
  return words.every((word) => shown.includes(word));
}
