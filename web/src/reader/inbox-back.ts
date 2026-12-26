import { useHistoryState } from "wouter/use-browser-location";

/**
 * Which list of the inbox an article was opened from (one subscription, 存網址, a name, 全部), kept with its entry in the
 * browser's history: 收件匣 and 略過 go back to it, also after a reload. Its address stays the article's alone.
 */
export const openedFrom = (list: string) => ({ inboxList: list });

/** the list to go back to; the whole inbox when the article was not opened from one (a link, a new tab) */
export function useInboxBack(): string {
  const list = (useHistoryState() as { inboxList?: unknown } | null)?.inboxList;
  return typeof list === "string" && /^\/inbox(?:[/?]|$)/.test(list) ? list : "/inbox";
}
