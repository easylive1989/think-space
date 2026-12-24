import { plainText, type ArticleRecord, type ArticleSaveResult } from "@think/shared";
import { DomainError } from "./errors";

/**
 * The Article aggregate: a saved web page or a note in the reading area. Every edit names the version it was based
 * on, so neither the reader nor the CLI silently overwrites the other; moving it between folders is not an edit.
 */
export type Article = ArticleRecord & {
  /** an inbox article sent in with a key (think inbox add --key): sending the same key again replaces it */
  inboxKey?: string;
  /** an inbox article skipped: not listed, deleted by the next expiry run unless brought back */
  inboxSkippedAt?: number;
};

/** where an article sent to the inbox lists: its own name (--source; absent: 存網址), and its key */
export interface InboxPlace { source?: string; key?: string }

/** still in the inbox: not kept in 文件 (it has no folder) */
export const inInbox = (a: Pick<Article, "inboxSince">) => a.inboxSince !== undefined;

const INBOX_SOURCE_MAX = 60;

/** a new article held in the inbox from now: whatever folder or date it was given is not its own there */
export function holdArticle(article: Article, place: InboxPlace, now: number): Article {
  const { folderId: _f, publishedOn: _d, ...rest } = article;
  const source = place.source?.trim() ? Array.from(place.source.trim()).slice(0, INBOX_SOURCE_MAX).join("") : undefined;
  return { ...rest, inboxSince: now, ...(source ? { inboxSource: source } : {}), ...(place.key ? { inboxKey: place.key } : {}) };
}

/** skipped in the inbox: not listed, and deleted by the next expiry run unless brought back first */
export function skipHeld(article: Article, now: number): Article {
  if (!inInbox(article)) throw new DomainError("not_in_inbox");
  return { ...article, inboxSkippedAt: now };
}

/** brought back after a skip; `since` given (移回收件匣, or saved again): its thirty days start again then */
export function unskipHeld(article: Article, since?: number): Article {
  if (!inInbox(article)) throw new DomainError("not_in_inbox");
  const { inboxSkippedAt: _, ...rest } = article;
  return since === undefined ? rest : { ...rest, inboxSince: since };
}

/**
 * kept in 文件, in a folder (null: 未分類). Like a move, not an edit: the version and the time it was last edited stay
 * (a translation running meanwhile still writes it). DomainError "not_in_inbox" for one already in 文件
 */
export function keepArticle(article: Article, folderId: string | null): Article {
  if (!inInbox(article)) throw new DomainError("not_in_inbox");
  const { inboxSince: _s, inboxSource: _o, inboxKey: _k, inboxSkippedAt: _x, folderId: _f, ...rest } = article;
  return { ...rest, ...(folderId ? { folderId } : {}) };
}

/**
 * an HTML article's body as it is kept: cleaned (infrastructure/web/html-clean), its style sheets then what its body
 * shows, nothing in it that runs; only an HtmlCleaner makes one
 */
export interface CleanHtml {
  html: string;
  /** the page's <title>, else its first <h1> */
  title?: string;
}

/**
 * html: an HTML article (its body is the page, cleaned); pdf: a PDF article (its file, kept already; body is its words,
 * shared/src/pdf-text.ts); else body is markdown
 */
export interface NewArticle {
  title?: string; body: string; html?: CleanHtml; pdf?: { id: string }; folderId?: string; sourceUrl?: string; audioUrl?: string;
}
/** an HTML article's body is replaced by html, a markdown one's by body: the other is refused */
export interface ArticleEdit { title?: string; body?: string; html?: CleanHtml }

const isHtmlArticle = (a: Pick<Article, "format">) => a.format === "html";
const isPdfArticle = (a: Pick<Article, "format">) => a.format === "pdf";
/**
 * an article whose body is not written here (an HTML page, a PDF's words): only read; not edited, translated or
 * written by AI
 */
export const isFixedArticle = (a: Pick<Article, "format">) => isHtmlArticle(a) || isPdfArticle(a);
/** why such an article is not edited: DomainError "html_article" or "pdf_article" */
export const fixedArticleError = (a: Pick<Article, "format">) => new DomainError(isPdfArticle(a) ? "pdf_article" : "html_article");

const TITLE_MAX = 200;
/**
 * an article is long-form: a saved web page can run to a book chapter. Measured as JSON-escaped UTF-8, the limit
 * Notion sync once needed (room under the 5MB a file upload may be on a free workspace); kept as it was
 */
const utf8 = new TextEncoder();
const ARTICLE_BODY_MAX_BYTES = 4_000_000;
export const fitsArticleBody = (body: string) => utf8.encode(JSON.stringify({ body })).length <= ARTICLE_BODY_MAX_BYTES;
const UNTITLED = "未命名";

/** the given title, else the body's first non-empty line read as text (no heading or list markers), else 未命名 */
export function articleTitle(title: string | undefined, body: string): string {
  const given = title?.trim();
  if (given) return Array.from(given).slice(0, TITLE_MAX).join("");
  const line = plainText(body).split("\n").map((l) => l.replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/, "").trim())
    .find((l) => l.length > 0);
  return line ? Array.from(line).slice(0, TITLE_MAX).join("") : UNTITLED;
}

export const newArticle = (id: string, input: NewArticle, now: number): Article => ({
  id,
  // an HTML page is named by its <title> or <h1>, not by its first line of markup; a PDF by what was given (its own
  // title or its file's name), never by its words
  title: input.html ? articleTitle(input.title?.trim() || input.html.title, "") : input.pdf ? articleTitle(input.title, "") : articleTitle(input.title, input.body),
  ...(input.folderId ? { folderId: input.folderId } : {}),
  body: input.html ? input.html.html : input.body,
  ...(input.html ? { format: "html" as const } : input.pdf ? { format: "pdf" as const, pdfId: input.pdf.id } : {}),
  ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
  ...(input.audioUrl ? { audioUrl: input.audioUrl } : {}),
  version: 1,
  createdAt: now,
  updatedAt: now,
});

/**
 * a blank title keeps the current one. An article stays as it was written: an HTML one's body is replaced by HTML
 * (DomainError "html_article" for markdown), a markdown one's by markdown ("not_html" for HTML)
 */
export function editArticle(current: Article, edit: ArticleEdit, base: number, now: number): ArticleSaveResult {
  // a PDF article's words are its PDF's: only its title changes
  if (isPdfArticle(current) && (edit.body !== undefined || edit.html)) throw new DomainError("pdf_article");
  if (isHtmlArticle(current) && edit.body !== undefined) throw new DomainError("html_article");
  if (!isHtmlArticle(current) && edit.html) throw new DomainError("not_html");
  if (base !== current.version) return { ok: false, conflict: { version: current.version } };
  return {
    ok: true,
    article: {
      ...current,
      title: edit.title?.trim() ? articleTitle(edit.title, "") : current.title,
      body: edit.html ? edit.html.html : edit.body ?? current.body,
      version: current.version + 1,
      updatedAt: now,
    },
  };
}

/**
 * words put at the end of a markdown article (a highlight sent there, 送到文章), after a blank line: an edit made on
 * what the article holds now, so it needs no version from the sender and leaves nothing of it out. DomainError
 * "html_article" or "pdf_article" for an article whose words are not markdown, "too_long" when it would not fit.
 */
export function appendToArticle(current: Article, markdown: string, now: number): Article {
  if (isPdfArticle(current) || isHtmlArticle(current)) throw fixedArticleError(current);
  const before = current.body.trimEnd();
  const body = `${before ? `${before}\n\n` : ""}${markdown.trim()}\n`;
  if (!fitsArticleBody(body)) throw new DomainError("too_long");
  return { ...current, body, version: current.version + 1, updatedAt: now };
}

/** audioUrl null: no audio. Like a move, not an edit: the version and the time it was last edited stay */
export function setArticleAudio(current: Article, audioUrl: string | null): Article {
  const { audioUrl: _, ...rest } = current;
  return { ...rest, ...(audioUrl ? { audioUrl } : {}) };
}

/** sourceUrl null: a note, not from a page. Like a move, not an edit: the version and the time it was last edited stay */
export function setArticleSource(current: Article, sourceUrl: string | null): Article {
  const { sourceUrl: _, ...rest } = current;
  return { ...rest, ...(sourceUrl ? { sourceUrl } : {}) };
}

/** folderId null: to 未分類 */
export function moveArticle(current: Article, folderId: string | null): Article {
  const { folderId: _, ...rest } = current;
  return { ...rest, ...(folderId ? { folderId } : {}) };
}

export const SUMMARY_MAX = 1000;

/** a real calendar date written YYYY-MM-DD */
export function isPublishedOn(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

/**
 * its date and summary on the blog (null or blank: none). Not an edit: the version and the
 * time it was last edited stay. The caller checks the date (isPublishedOn) and the summary's length
 */
export function setArticlePublication(current: Article, set: { publishedOn?: string | null; summary?: string | null }): Article {
  const { publishedOn, summary, brief, ...rest } = current;
  const day = set.publishedOn === undefined ? publishedOn : set.publishedOn || undefined;
  const text = set.summary === undefined ? summary : set.summary?.trim() || undefined;
  // the owner writing the summary themselves: it is no longer AI 簡介's
  const ai = set.summary === undefined && brief && text ? { brief } : {};
  return { ...rest, ...(day ? { publishedOn: day } : {}), ...(text ? { summary: text } : {}), ...ai };
}

