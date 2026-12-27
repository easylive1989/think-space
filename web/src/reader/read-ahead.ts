import type { ArticleRecord } from "@think/shared";
import { api } from "../api/client";

/** how long the list waits for the article pressed before it goes to its page anyway */
export const AHEAD_MS = 300;

let ahead: { id: string; article?: ArticleRecord } | null = null;

/**
 * Reads an article of the inbox while the list is still there; its page then draws it at once (takeAhead). What it
 * gives forgets it, for when the page is not gone to after all; one read since is kept.
 */
export async function readAhead(id: string): Promise<() => void> {
  const mine: NonNullable<typeof ahead> = { id };
  ahead = mine;
  let timer = 0;
  await Promise.race([
    // (what went wrong is the page's to say: it asks again)
    api.inboxArticle(id).then((article) => { mine.article = article; }, () => {}),
    new Promise<void>((done) => { timer = window.setTimeout(done, AHEAD_MS); }),
  ]);
  window.clearTimeout(timer);
  return () => { if (ahead === mine) ahead = null; };
}

/** what was read ahead for this page, once; nothing is kept for another */
export function takeAhead(id: string): ArticleRecord | undefined {
  const got = ahead?.id === id ? ahead.article : undefined;
  ahead = null;
  return got;
}
