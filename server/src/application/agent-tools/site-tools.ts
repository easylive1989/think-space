import { describeElements, articleWords, MENTION_RE, spaceBounds, type HighlightItem, type SearchResult } from "@think/shared";
import { KIND_READ, type AskScope, type NamedKind } from "../../domain/ask-within";
import type { BookText } from "../../domain/book-text";
import type { Ebook } from "../../domain/ebook";
import { DomainError } from "../../domain/errors";
import { findInBook, readBook } from "../book-reading";
import { BookTextError } from "../book-texts";
import type { AgentTool, ToolOutcome } from "../agent-loop";
import type { CanvasService } from "../canvas-service";

/** what AI 生成 reads the rest of the site with: the owner's own use cases, as the connector's read tools do */
export interface AgentSiteReaders {
  search(q: string, opts: { limit: number }): SearchResult;
  lookup(ids: string[]): unknown[];
  /** an article of the owner's documents, or one in the inbox */
  article(id: string): { id: string; title: string; body: string; format?: string } | undefined;
  /** an article of the owner's documents only (問 AI reads the inbox only when the question names the article) */
  docArticle(id: string): { id: string; title: string; body: string; format?: string } | undefined;
  /** a book's or article's highlights, the first made first */
  highlights(docId: string): HighlightItem[];
  /** the e-book to read for an id: an e-book's own, or a 書庫 book's that has one ("paper": it has none); undefined: no such book */
  ebookOf(id: string): { ebookId: string } | "paper" | undefined;
  /** an e-book's words (application/book-reading); throws DomainError "doc_not_found", "no_book_file", or BookTextError */
  bookText(ebookId: string): Promise<{ book: Ebook; text: BookText }>;
  canvas: Pick<CanvasService, "open">;
}

/** how 問 AI reads: only what its scope lets it, never the inbox, and a book's or article's highlights too */
export interface AskReading { scope: AskScope }

/** what a tool says of something outside 問 AI's scope */
const OUTSIDE = "這個不在這次問的範圍裡。";
/** a summary lookup gave, as 問 AI's scope sees it (what is not found stays as it is) */
function inScope(scope: AskScope, found: unknown): boolean {
  const s = found as { status?: string; id: string; kind?: string; spaceId?: string; bookId?: string; doc?: { kind: "book" | "article"; id: string } };
  if (s.status !== "ok") return true;
  if (s.kind !== "article" && scope.named(s.id)) return true;
  if (s.kind === "article") return scope.article(s.id);
  if (s.kind === "book") return scope.book(s.bookId ?? s.id);
  if (s.kind === "highlight") return scope.highlight(s.doc);
  return !!s.spaceId && scope.space(s.spaceId);
}

/** a book's or article's highlights listed at most */
const HIGHLIGHTS_MAX = 200;

/** a book is read this many characters at a time at most (the connector's read_book reads as much by default) */
const BOOK_PART = 20_000;
/** places of words found in a book listed at most */
const BOOK_FOUND_MAX = 20;

/** why a book's words could not be read, in words the model can act on */
function bookFailure(err: unknown): ToolOutcome {
  if (err instanceof BookTextError) {
    if (err.code === "no_text") return fail("這本書讀不到文字（可能是掃描的 PDF，只有圖片）。", "書讀不到文字");
    if (err.code === "busy") return fail("伺服器正在忙著讀別的東西，等一下再試。", "伺服器在忙");
    return fail("這本書的檔案打不開（可能損壞或加密）。", "書打不開");
  }
  if (err instanceof DomainError && err.code === "no_book_file") return fail("這本書的電子書檔不在伺服器上，讀不到。", "讀不到書");
  if (err instanceof DomainError && err.code === "doc_not_found") return fail("找不到書（用 search 找 id）。", "找不到書");
  throw err;
}

/** "第 3 章", "第 1–3 章", "第 12–20 頁" */
const partsSaid = (parts: { n: number }[], unit: "page" | "chapter") => {
  const first = parts[0]?.n;
  const last = parts.at(-1)?.n;
  const range = first === undefined ? "" : first === last ? `${first}` : `${first}–${last}`;
  return range ? `第 ${range} ${unit === "page" ? "頁" : "章"}` : "";
};

/** an article longer than this is read a part at a time */
const READ_PART = 24_000;

const json = (value: unknown) => JSON.stringify(value);
const fail = (content: string, summary: string): ToolOutcome => ({ content, isError: true, summary });
const short = (s: string, n = 20) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * The site AI 生成 may read (docs/superpowers/specs/2026-11-25-ai-agent-design.md 2.3), on an article and on a
 * whiteboard alike: search, lookup of mentions, another article, another whiteboard. Only reads: the first version
 * writes nothing but the article or whiteboard it was opened on, and fetches nothing from outside (the provider's own
 * web search aside).
 */
export function createAgentSiteTools(readers: AgentSiteReaders) {
  /** what an id is; undefined: nothing there, or an inbox article (only `article` knows which of those may be told) */
  const kindOf = (id: string, article: (id: string) => unknown): NamedKind | undefined => {
    const book = readers.ebookOf(id);
    if (book) return book === "paper" ? "paper" : "book";
    if (article(id)) return "article";
    const found = readers.lookup([id])[0] as { status?: string; kind?: string } | undefined;
    if (found?.status !== "ok" || !found.kind) return undefined;
    return found.kind === "space" || found.kind === "highlight" ? found.kind : found.kind === "article" || found.kind === "book" ? undefined : "card";
  };
  return {
    /** what something the question names is (an inbox article too: naming it lets it in) */
    namedKind: (id: string) => kindOf(id, readers.article),
    /** the tools; ask: as 問 AI reads (its scope, no inbox, and read_highlights) */
    tools(ask?: AskReading): AgentTool[] {
      const scope = ask?.scope;
      // 問 AI: 文件 only, and an inbox article the question names (the one read under the dialog, 2026-12-09 Paul's ask)
      const readArticle = (id: string) => (!scope ? readers.article(id) : readers.docArticle(id) ?? (scope.named(id) ? readers.article(id) : undefined));
      /** an id given to a tool that reads something else: which tool reads it (undefined: nothing is there) */
      const otherTool = (id: string, wanted: string): ToolOutcome | undefined => {
        const is = kindOf(id, readArticle);
        return is && fail(`「${id}」是${KIND_READ[is].name}，不是${wanted}：請改${KIND_READ[is].how}。`, `用錯工具：這是${KIND_READ[is].name}，不是${wanted}`);
      };
      const tools: AgentTool[] = [
        {
          spec: {
            name: "search",
            description: "搜尋使用者 Think Space 裡的白板、卡片、文章與筆記、書（只比對書名與作者）與畫線，和網站上的搜尋一樣。回傳 id，可以再用 read_other_article、read_other_space 讀，或寫成提及 [[id|名稱]]。",
            schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false },
          },
          async run(input) {
            const query = (input as { query?: unknown } | null)?.query;
            if (typeof query !== "string" || !query.trim()) return fail("query 要是不空的字串。", "搜尋失敗");
            const found = readers.search(query.trim().slice(0, 200), { limit: scope ? 40 : 15 });
            // 問 AI: only what its scope holds (searched wider, so a narrow scope still finds 15)
            const r = scope ? {
              spaces: found.spaces.filter((s) => scope.space(s.id)).slice(0, 15),
              elements: found.elements.filter((h) => scope.space(h.element.spaceId)).slice(0, 15),
              articles: found.articles.filter((h) => scope.article(h.article.id)).slice(0, 15),
              books: found.books.filter((h) => scope.book(h.book.bookId)).slice(0, 15),
              highlights: found.highlights.filter((h) => scope.named(h.highlight.id) || scope.highlight(h.highlight.doc)).slice(0, 15),
            } : found;
            return {
              content: json({
                spaces: r.spaces.map((s) => ({ id: s.id, name: s.name })),
                cards: r.elements.map((h) => ({ id: h.element.id, kind: h.element.kind, text: h.snippet.text, spaceId: h.element.spaceId, space: h.element.spaceName })),
                articles: r.articles.map((h) => ({ id: h.article.id, title: h.article.label, folder: h.article.folderPath || null, text: h.snippet.text })),
                books: r.books.map((h) => ({ id: h.book.bookId, title: h.book.label, author: h.author ?? null })),
                highlights: r.highlights.map((h) => ({ id: h.highlight.id, quote: h.snippet.text, source: h.highlight.label, ...(ask && h.highlight.doc ? { doc: h.highlight.doc.id } : {}) })),
              }),
              summary: `搜尋了「${short(query.trim())}」`,
            };
          },
        },
        {
          spec: {
            name: "lookup",
            description: "查 [[id|…]] 提及指到什麼：白板、卡片、文章、書或畫線的摘要。",
            schema: { type: "object", properties: { ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50 } }, required: ["ids"], additionalProperties: false },
          },
          async run(input) {
            const ids = (input as { ids?: unknown } | null)?.ids;
            if (!Array.isArray(ids) || !ids.length || !ids.every((x) => typeof x === "string")) return fail("ids 要是 id 的清單。", "查提及失敗");
            const found = readers.lookup((ids as string[]).slice(0, 50));
            return { content: json(scope ? found.map((s) => (inScope(scope, s) ? s : { id: (s as { id?: unknown }).id, status: "outside" })) : found), summary: `查了 ${ids.length} 個提及` };
          },
        },
        {
          spec: {
            name: "read_other_article",
            description: "讀使用者的另一篇文章或筆記（只能讀，不能改）：標題、markdown 內文、提到的 id。很長的文章一次讀一部分：from 是從第幾個字開始。",
            schema: { type: "object", properties: { id: { type: "string" }, from: { type: "integer" } }, required: ["id"], additionalProperties: false },
          },
          async run(input) {
            const { id, from } = (input ?? {}) as { id?: unknown; from?: unknown };
            if (typeof id !== "string") return fail("id 要是文章的 id。", "讀文章失敗");
            const article = readArticle(id);
            if (!article) return otherTool(id, "文章") ?? fail(`找不到文章「${id}」（用 search 找 id）。`, "找不到文章");
            if (scope && !scope.article(id)) return fail(OUTSIDE, "不在範圍裡");
            const html = article.format === "html";
            const pdf = article.format === "pdf";
            // a PDF's words, a blank line between pages (articleWords)
            const body = html || pdf ? articleWords({ body: article.body, format: article.format }) : article.body;
            const start = typeof from === "number" && from > 0 ? Math.floor(from) : 0;
            const part = body.slice(start, start + READ_PART);
            return {
              content: json({
                id: article.id, title: article.title, ...(html || pdf ? { format: article.format } : {}),
                mentions: html || pdf ? [] : [...new Set([...body.matchAll(MENTION_RE)].map((m) => m[1]!))],
                length: body.length, from: start, body: part, ...(start + part.length < body.length ? { more: true } : {}),
              }),
              summary: `讀了「${short(article.title)}」`,
            };
          },
        },
        {
          spec: {
            name: "read_other_space",
            description: "讀使用者的另一個白板（只能讀，不能改）：名稱與每個元素的種類、位置、大小、文字。",
            schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
          },
          async run(input) {
            const id = (input as { id?: unknown } | null)?.id;
            if (typeof id !== "string") return fail("id 要是白板的 id。", "讀白板失敗");
            if (scope && !scope.space(id)) return fail(OUTSIDE, "不在範圍裡");
            const opened = readers.canvas.open(id);
            if (!opened) return otherTool(id, "白板") ?? fail(`找不到白板「${id}」（用 search 找 id）。`, "找不到白板");
            return {
              content: json({ id: opened.space.id, name: opened.space.name, bounds: spaceBounds(opened.elements), elements: describeElements(opened.elements, false, opened.sharedCards) }),
              summary: `讀了白板「${short(opened.space.name)}」`,
            };
          },
        },
      ];
      if (!scope) return tools;
      tools.push({
        spec: {
          name: "read_highlights",
          description: "列出一本書或一篇文章的畫線（引文、位置、id），先畫的在前。doc 是書或文章的 id（search 的 books、articles，或畫線的 doc）。search 只找得到引文裡有那個字的畫線，要看一本書畫了什麼用這個。",
          schema: { type: "object", properties: { doc: { type: "string" } }, required: ["doc"], additionalProperties: false },
        },
        async run(input) {
          const doc = (input as { doc?: unknown } | null)?.doc;
          if (typeof doc !== "string" || !doc) return fail("doc 要是書或文章的 id。", "讀畫線失敗");
          const items = readers.highlights(doc);
          if (!items.length) return fail(`「${doc}」沒有畫線（或不是書、文章的 id）。`, "沒有畫線");
          // what it is, from the highlights themselves: an article not in 文件 (deleted, or in the inbox) is not read
          const kind = items[0]!.highlight.doc?.kind ?? "book";
          if (kind === "article" && !readers.docArticle(doc)) return fail(OUTSIDE, "不在範圍裡");
          if (!scope.highlight({ kind, id: doc })) return fail(OUTSIDE, "不在範圍裡");
          const title = items[0]!.doc?.title ?? "";
          return {
            content: json({
              doc, kind, title, count: items.length,
              highlights: items.slice(0, HIGHLIGHTS_MAX).map((h) => ({ id: h.highlight.id, quote: h.highlight.quote, where: h.highlight.where || null })),
              ...(items.length > HIGHLIGHTS_MAX ? { more: true } : {}),
            }),
            summary: `讀了「${short(title)}」的 ${items.length} 段畫線`,
          };
        },
      });
      tools.push({
        spec: {
          name: "read_book",
          description: "讀書庫裡一本書（有電子書檔的）的內容：PDF 一頁一頁（unit 是 page）、EPUB 一章一章（unit 是 chapter，帶章名）。"
            + "回答有 total（總頁數或章數）、toc（目錄：標題與第幾頁或第幾章）、parts（每頁或每章的 n 與文字）與 next（下次從哪裡讀，null 是讀完了）。"
            + `一次最多 ${BOOK_PART} 個字，一頁或一章放不下時從中間切開，next 的 at 是從那頁或那章的第幾個字接著讀。`
            + "問某一章時先不給 from 讀一次看 toc，再用 from 讀那一章。給 find 就在整本書裡找字（空白不算），回答 matches：在第幾頁或第幾章與前後的字。"
            + "id 是書的 id（search 的 books、lookup 的書，或使用者指定的書）。出處寫書的 id，名稱寫「書名 · 章名」（章名照 toc 的標題寫全）或 PDF 的「書名 p.12」，使用者點了就打開到那一章或那一頁。",
          schema: {
            type: "object",
            properties: { id: { type: "string" }, from: { type: "integer", minimum: 1 }, at: { type: "integer", minimum: 0 }, find: { type: "string" } },
            required: ["id"], additionalProperties: false,
          },
        },
        async run(input) {
          const { id, from, at, find } = (input ?? {}) as { id?: unknown; from?: unknown; at?: unknown; find?: unknown };
          if (typeof id !== "string" || !id) return fail("id 要是書的 id。", "讀書失敗");
          const of = readers.ebookOf(id);
          if (!of) return otherTool(id, "書") ?? fail(`找不到書「${id}」（用 search 找 id）。`, "找不到書");
          if (!scope.book(id) && (of === "paper" || !scope.book(of.ebookId))) return fail(OUTSIDE, "不在範圍裡");
          if (of === "paper") return fail("這本書沒有電子書檔（是紙本書），讀不到內容；可以用 read_highlights 讀它的畫線。", "沒有電子書檔");
          try {
            const { book, text } = await readers.bookText(of.ebookId);
            if (typeof find === "string" && find.trim()) {
              const words = find.trim().slice(0, 200);
              return { content: json(findInBook(book, text, words, BOOK_FOUND_MAX)), summary: `在《${short(book.title)}》找「${short(words)}」` };
            }
            const read = readBook(book, text, {
              from: typeof from === "number" && from >= 1 ? Math.floor(from) : 1,
              at: typeof at === "number" && at > 0 ? Math.floor(at) : 0,
              max: BOOK_PART,
            });
            return { content: json(read), summary: `讀了《${short(book.title)}》${partsSaid(read.parts, read.unit)}` };
          } catch (err) {
            return bookFailure(err);
          }
        },
      });
      return tools;
    },
  };
}

export type AgentSiteTools = ReturnType<typeof createAgentSiteTools>;
