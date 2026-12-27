import type { InboxItem } from "@think/shared";
import { api } from "../api/client";
import { keepLater, keptOf } from "../ui/kept";

interface Page { preload(): Promise<void>; loaded(): boolean }

/** what each list draws first (its own keys, ui/kept.ts), read before it is gone to the first time */
const LISTS: Record<string, () => [string, () => Promise<unknown>][]> = {
  "/spaces": () => [["spaces", api.listSpaces], ["spaces.groups", api.listGroups]],
  "/books": () => [["books", api.listEbooks], ["books.listed", api.listBooks], ["books.categories", api.listBookCategories]],
  "/read": () => [["docs.folders", api.listFolders], ["docs.articles", api.listArticles]],
  "/inbox": () => [["inbox.feeds", api.listFeeds], ["inbox.sources", api.inboxSources], ["inbox.groups", api.listFeedGroups],
    ["inbox.lists", () => api.inbox({}).then((all: InboxItem[]) => ({ "": all }))]],
};

/**
 * What a page needs so that it is drawn whole as it is gone to: its code, and a list never opened yet. Undefined when all
 * of it is here. The page reads its list again itself, and says what went wrong.
 */
export function preparePage(path: string, page: Page | null): Promise<unknown> | undefined {
  const keep = keepLater();
  const needs: Promise<unknown>[] = [];
  if (page && !page.loaded()) needs.push(page.preload());
  for (const [key, read] of LISTS[path]?.() ?? []) {
    if (keptOf(key) === undefined) needs.push(read().then((got) => { if (keptOf(key) === undefined) keep(key, got); }, () => {}));
  }
  return needs.length ? Promise.all(needs) : undefined;
}
