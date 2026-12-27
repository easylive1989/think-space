/**
 * An article read in the inbox left it from there (略過, 放到文件): the list beside it (InboxView, which stays while the
 * article is read) takes it out at once, not only when it is read again.
 */
type How = "skipped" | "kept";
const listeners = new Set<(articleId: string, how: How) => void>();

export const articleLeft = (articleId: string, how: How): void => { for (const l of listeners) l(articleId, how); };

export function onArticleLeft(listener: (articleId: string, how: How) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
