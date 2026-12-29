/**
 * What was typed into an article and not yet sent to the server (it goes there only on 完成 or Ctrl/⌘ S): kept on this
 * device (localStorage), one per article, so a closed or crashed tab loses nothing. `base` is the server version it
 * was written on, so saving it later still cannot overwrite a newer copy.
 */
export type ArticleDraft = { title: string; body: string; base: number; at: number };

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const PREFIX = "think.articleDraft.";
const key = (articleId: string) => `${PREFIX}${articleId}`;

export function readDraft(storage: Pick<Storage, "getItem"> | null, articleId: string): ArticleDraft | null {
  try {
    const raw = storage?.getItem(key(articleId));
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<ArticleDraft>;
    if (typeof d.title !== "string" || typeof d.body !== "string" || typeof d.base !== "number" || typeof d.at !== "number") return null;
    return { title: d.title, body: d.body, base: d.base, at: d.at };
  } catch {
    return null;
  }
}

/** false when it could not be kept */
export function writeDraft(storage: Store | null, articleId: string, draft: ArticleDraft): boolean {
  try {
    storage?.setItem(key(articleId), JSON.stringify(draft));
    return !!storage;
  } catch {
    // full or blocked: the editor says so, and the leave-page warning still guards it
    return false;
  }
}

export function dropDraft(storage: Store | null, articleId: string): void {
  try {
    storage?.removeItem(key(articleId));
  } catch {
  }
}

/** every draft this device keeps, the last typed in first */
export function listDrafts(storage: Pick<Storage, "getItem" | "key" | "length"> | null): { articleId: string; draft: ArticleDraft }[] {
  try {
    if (!storage) return [];
    const ids = Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? "").filter((k) => k.startsWith(PREFIX)).map((k) => k.slice(PREFIX.length));
    return ids.flatMap((articleId) => {
      const draft = readDraft(storage, articleId);
      return draft ? [{ articleId, draft }] : [];
    }).sort((a, b) => b.draft.at - a.draft.at);
  } catch {
    return [];
  }
}
