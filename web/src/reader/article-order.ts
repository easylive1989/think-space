import type { ArticleOrder } from "./folder-tree";

/** how the reading tree lists articles and which way round: one choice on this device (localStorage) */
export interface ArticleSort { by: ArticleOrder; reversed: boolean }

const KEY = "think.reader.articleOrder";
const REVERSED_KEY = "think.reader.articleOrderReversed";
const ORDERS: readonly ArticleOrder[] = ["created", "updated", "name"];
const DEFAULT: ArticleSort = { by: "created", reversed: false };

export function articleSort(storage: Pick<Storage, "getItem"> | null): ArticleSort {
  try {
    const saved = storage?.getItem(KEY);
    return { by: ORDERS.find((o) => o === saved) ?? "created", reversed: storage?.getItem(REVERSED_KEY) === "1" };
  } catch {
    return { ...DEFAULT };
  }
}

export function rememberArticleSort(storage: Pick<Storage, "setItem" | "removeItem"> | null, sort: ArticleSort): void {
  try {
    if (sort.by === "created") storage?.removeItem(KEY);
    else storage?.setItem(KEY, sort.by);
    if (sort.reversed) storage?.setItem(REVERSED_KEY, "1");
    else storage?.removeItem(REVERSED_KEY);
  } catch {
    // a private window: kept for this visit only
  }
}
