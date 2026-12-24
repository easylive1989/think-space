import type { MutableRefObject } from "react";
import type { HighlightItem } from "@think/shared";
import type { SearchTarget } from "../search/SearchResults";

/**
 * A board in the panel beside what is read (SpacePanel.tsx), not a page of its own: a free board's canvas or a mind
 * map. It has no ←, leaves the ribbon's 搜尋 to the page, and opens what it links to through `go` instead of going
 * there itself.
 */
export interface BoardPanel {
  /** after what is pending is saved: another board (or a card, a node in one) in the panel, anything else beside it */
  go(target: SearchTarget): void;
  /** the element (a card, a node) shown and selected first, instead of the whole board */
  focus?: string;
  /** a newer version of the board was asked for: the panel opens it again (the page beside it stays) */
  reload(): void;
  /** what the page beside it can do here, while the board is open */
  control: MutableRefObject<PanelBoardControl | null>;
}

/** what the panel shows (a board, or an article read there), for the reader beside it */
export interface PanelBoardControl {
  /** the board is drawn */
  ready(): boolean;
  /**
   * a highlight put into this board, in the middle of what the panel shows; false when it could not be. Only a free
   * board has it: a mind map holds no cards, so 送到白板 asks with its dialog instead
   */
  placeHighlight?(item: HighlightItem): Promise<boolean>;
  /**
   * an article read in the panel (not a board): the highlight put at its end (送到文章); false when it could not be.
   * Only a markdown article has it, and ready() is false while it is edited
   */
  putInArticle?(item: HighlightItem): Promise<boolean>;
  /** before the panel closes or shows another board: what is typed is sent, and changes refused are not dropped unasked */
  mayLeave(): Promise<boolean>;
}
