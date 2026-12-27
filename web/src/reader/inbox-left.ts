/**
 * An article read in the inbox left it from there (略過, 放到文件): the list beside it (InboxView, which stays while the
 * article is read) takes it out at once, not only when it is read again.
 */
const listeners = new Set<(articleId: string) => void>();

export const articleLeft = (articleId: string): void => { for (const l of listeners) l(articleId); };

export function onArticleLeft(listener: (articleId: string) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
