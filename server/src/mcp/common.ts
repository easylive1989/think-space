import type { FolderRecord, TodoRecord } from "@think/shared";
import { BookTextError } from "../application/book-texts";
import { DomainError } from "../domain/errors";
import type { Services } from "../services";

/* what the Claude connector's tools share: how they answer, and how they find what Claude names */

/** a tool's answer: JSON, which Claude reads well */
export const answer = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });
/** a tool that could not do what was asked, in words Claude can act on */
export const refusal = (message: string) => ({ content: [{ type: "text" as const, text: message }], isError: true });

/** a 待辦 as the tools say it; what came of it only once it is done, as on the site */
export const todoRow = (t: TodoRecord) => ({
  id: t.id, text: t.text, state: t.state, ...(t.state === "done" && t.result ? { result: t.result } : {}),
  createdAt: new Date(t.createdAt).toISOString(), ...(t.endedAt === undefined ? {} : { endedAt: new Date(t.endedAt).toISOString() }),
});
/** where the site lists them */
export const todosUrl = (site: string) => `${site}/inbox/todos`;

/** a folder's path in the tree, e.g. 讀書/心理學 */
export const pathOf = (f: FolderRecord, all: FolderRecord[]): string => {
  const byId = new Map(all.map((x) => [x.id, x]));
  const names: string[] = [];
  for (let at: FolderRecord | undefined = f, n = 0; at && n < 100; at = at.parentId ? byId.get(at.parentId) : undefined, n++) names.unshift(at.name);
  return names.join("/");
};

/** the folder with this id, else every folder at this path (讀書/心理學): more than one when siblings share a name */
export function findFolder(ref: string, all: FolderRecord[]): FolderRecord[] {
  const byId = all.find((x) => x.id === ref);
  if (byId) return [byId];
  const path = ref.trim().replace(/^\/+|\/+$/g, "");
  return all.filter((x) => pathOf(x, all) === path);
}

/** a space by its id or its exact name */
export function findSpace(services: Services, ref: string) {
  const all = services.spaces.list();
  const byId = all.find((s) => s.id === ref);
  if (byId) return { space: byId };
  const named = all.filter((s) => s.name === ref.trim());
  if (named.length === 1) return { space: named[0]! };
  if (named.length > 1) return { error: `有 ${named.length} 個白板都叫「${ref}」，請改用 id：${named.map((s) => s.id).join("、")}` };
  return { error: `找不到白板「${ref}」（用 list_spaces 列出所有白板）` };
}

/**
 * A book's e-book (its file, what read_book reads) by the e-book's id, the book's (書的資訊) id, or the exact title of
 * either; or why not: no such book, more than one of that title, or a book with no file (a paper book)
 */
export function findEbook(services: Services, ref: string): { ebookId: string; error?: undefined } | { error: string } {
  const ebooks = services.books.list();
  const listed = services.listedBooks.list();
  if (ebooks.some((e) => e.id === ref)) return { ebookId: ref };
  const byListed = listed.find((b) => b.id === ref);
  const title = ref.trim();
  const named = byListed ? [byListed] : listed.filter((b) => b.title === title);
  const ids = new Set([...named.flatMap((b) => (b.bookId ? [b.bookId] : [])), ...ebooks.filter((e) => e.title === title).map((e) => e.id)]);
  if (ids.size === 1) return { ebookId: [...ids][0]! };
  if (ids.size > 1) return { error: `有 ${ids.size} 本書都叫「${ref}」，請改用 id（list_books 列出）：${[...ids].join("、")}` };
  if (named.length > 0) return { error: `《${named[0]!.title}》沒有電子書檔（是紙本書），讀不到內容；要畫線請用 source 手打出處，例如「${named[0]!.title} p.32」。` };
  return { error: `找不到書「${ref}」（用 list_books 列出書庫）` };
}

/** why a book or the words in it could not be read or highlighted, in words Claude can act on; anything else is rethrown */
export function bookFailure(err: unknown) {
  if (err instanceof BookTextError) {
    if (err.code === "no_text") return refusal("這本書讀不到文字（可能是掃描的 PDF，只有圖片）。什麼都沒有改。");
    if (err.code === "busy") return refusal("伺服器正在忙著讀別的東西，請稍後再試。什麼都沒有改。");
    return refusal("這本書的檔案打不開（可能損壞或加密）。什麼都沒有改。");
  }
  if (err instanceof DomainError) {
    const said: Partial<Record<string, string>> = {
      doc_not_found: "找不到這本書或這篇文章（用 list_books、search 找）。",
      no_book_file: "這本書的電子書檔不在伺服器上，讀不到。",
      article_in_inbox: "這篇文章在收件匣裡，收件匣的文章不能畫線：先用 keep_article 放到文件。",
      html_article: "HTML 文章不能畫線。",
      quote_not_found: "在原文裡找不到這段字：引文要照 read_book／read_article 讀到的原文（標點也一樣，空白不算），不能改寫或摘要。",
      quote_spans_chapters: "這段字跨了兩章：EPUB 的畫線要在同一章裡，請分成兩條。",
    };
    const message = said[err.code];
    if (message) return refusal(`${message}什麼都沒有改。`);
  }
  throw err;
}
