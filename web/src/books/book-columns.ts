import type { EbookSideTab } from "./EbookSide";

/**
 * Which of a book's columns are open beside it on a wide screen: its table of contents at the left, 被提到 or 畫線 at
 * the right. One choice on this device, for every book (localStorage), as the reading area keeps its own; both closed
 * until opened. A phone has them as drawers, closed until asked for, so this does not touch it.
 */
const TOC = "think.book.toc";
const SIDE = "think.book.side";

export type BookColumns = { toc: boolean; side: EbookSideTab | null };

export function readBookColumns(storage: Pick<Storage, "getItem"> | null): BookColumns {
  try {
    const side = storage?.getItem(SIDE);
    return { toc: storage?.getItem(TOC) === "1", side: side === "backlinks" || side === "highlights" ? side : null };
  } catch {
    return { toc: false, side: null };
  }
}

export function rememberBookColumns(storage: Pick<Storage, "setItem" | "removeItem"> | null, columns: BookColumns): void {
  try {
    if (columns.toc) storage?.setItem(TOC, "1");
    else storage?.removeItem(TOC);
    if (columns.side) storage?.setItem(SIDE, columns.side);
    else storage?.removeItem(SIDE);
  } catch {
    // a private window: kept for this visit only
  }
}
