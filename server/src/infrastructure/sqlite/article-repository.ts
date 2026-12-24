import type Database from "better-sqlite3";
import { articleWords, CLIP_NOTES, INBOX_LIMIT, type ArticleBrief, type BriefSections, type ArticleListItem, type ClipNote, type PdfPlace } from "@think/shared";
import type { AnyArticleRepository, ArticleHistoryRepository, ArticleRepository, InboxArticleRepository } from "../../domain/repositories";
import type { Article } from "../../domain/article";
import { unindexElement } from "./element-index";
import { writeLinks } from "./links-writer";
import { writeSearch } from "../../search/index-writer";
import { reindexHighlightsOf } from "./highlight-repository";
import { createSqliteArticleHistory } from "./article-history-repository";
import type { ArticleVersionCause } from "@think/shared";

export interface ArticleRow {
  id: string; title: string; folder_id: string | null; body: string; source_url: string | null; audio_url: string | null;
  published_on: string | null; summary: string | null; format: string | null; version: number; created_at: number; updated_at: number;
  inbox_since: number | null; inbox_source: string | null; inbox_key: string | null; translated_at: number | null; inbox_skipped_at: number | null;
  /** AI 簡介's JSON (ArticleBrief); read with the whole article only (READ_COLUMNS) */
  brief?: string | null;
  /** a PDF article's file (schema v59); read with the article and the list (not ARTICLE_COLUMNS, which inserts) */
  pdf_id?: string | null;
  /** what clipping its page noticed (schema v57); read with the whole article only */
  clip_note?: string | null;
  /** AI 逐段大意's JSON (BriefSections, schema v58); read with the whole article only */
  brief_sections?: string | null;
}
const INBOX_COLUMNS = "inbox_since, inbox_source, inbox_key, translated_at, inbox_skipped_at";
const ARTICLE_COLUMNS = `id, title, folder_id, body, source_url, audio_url, published_on, summary, format, version, created_at, updated_at, ${INBOX_COLUMNS}`;
/** an article read by itself: with who wrote its summary (schema v55) */
const READ_COLUMNS = `${ARTICLE_COLUMNS}, brief, clip_note, brief_sections, pdf_id`;
const LIST_COLUMNS = `id, title, folder_id, source_url, audio_url, published_on, summary, format, version, created_at, updated_at, ${INBOX_COLUMNS}, pdf_id`;
/** an article of 文件: not one still in the inbox */
const IN_DOCS = "inbox_since IS NULL";
/** an inbox article a live subscription's entry fetched (the entry lists it, not 存網址) */
const FETCHED = `EXISTS (SELECT 1 FROM feed_items i JOIN feeds f ON f.id = i.feed_id AND f.deleted = 0 WHERE i.article_id = articles.id)`;

const toArticleItem = (r: Omit<ArticleRow, "body">): ArticleListItem => ({
  id: r.id, title: r.title, ...(r.folder_id ? { folderId: r.folder_id } : {}),
  ...(r.source_url ? { sourceUrl: r.source_url } : {}),
  ...(r.audio_url ? { audioUrl: r.audio_url } : {}),
  ...(r.published_on ? { publishedOn: r.published_on } : {}),
  ...(r.summary ? { summary: r.summary } : {}),
  ...(r.format === "html" || r.format === "pdf" ? { format: r.format } : {}),
  ...(r.pdf_id ? { pdfId: r.pdf_id } : {}),
  version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
  ...(r.translated_at !== null ? { translatedAt: r.translated_at } : {}),
});

/** an inbox article's place there, besides what any article has */
const inboxOf = (r: Omit<ArticleRow, "body">) => r.inbox_since === null ? {} : {
  inboxSince: r.inbox_since,
  ...(r.inbox_source !== null ? { inboxSource: r.inbox_source } : {}),
  ...(r.inbox_key !== null ? { inboxKey: r.inbox_key } : {}),
  ...(r.inbox_skipped_at !== null ? { inboxSkippedAt: r.inbox_skipped_at } : {}),
};

/** AI 簡介's who and when, when the summary is one (a summary written by the owner has none) */
function briefOf(r: ArticleRow): { brief?: ArticleBrief } {
  if (!r.brief || !r.summary) return {};
  try {
    const b = JSON.parse(r.brief) as ArticleBrief;
    if (typeof b.model !== "string" || typeof b.at !== "number") return {};
    return { brief: { model: b.model, at: b.at, ...(b.notesOnly ? { notesOnly: true as const } : {}) } };
  } catch {
    return {};
  }
}

/** AI 逐段大意's parts, each as it should be (a part not, left out) */
function briefSectionsOf(r: ArticleRow): { briefSections?: BriefSections } {
  if (!r.brief_sections) return {};
  try {
    const b = JSON.parse(r.brief_sections) as BriefSections;
    if (typeof b.model !== "string" || typeof b.at !== "number" || !Array.isArray(b.sections)) return {};
    const str = (v: unknown): v is string => typeof v === "string";
    const sections = b.sections.filter((x) => x && str(x.title) && str(x.gist) && str(x.anchor) && (x.at === undefined || str(x.at)))
      .map((x) => ({ title: x.title, gist: x.gist, anchor: x.anchor, ...(x.at ? { at: x.at } : {}) }));
    return sections.length ? { briefSections: { model: b.model, at: b.at, sections } } : {};
  } catch {
    return {};
  }
}

/** a note this server knows; anything else (a newer release rolled back) is not shown */
const clipNoteOf = (r: ArticleRow): { clipNote?: ClipNote } =>
  CLIP_NOTES.includes(r.clip_note as ClipNote) ? { clipNote: r.clip_note as ClipNote } : {};

const toArticle = (r: ArticleRow): Article => ({ ...toArticleItem(r), ...briefOf(r), ...briefSectionsOf(r), ...clipNoteOf(r), ...inboxOf(r), body: r.body });

/**
 * what search and mentions read from an article: its title is searchable too; only its body links. An HTML article
 * is searched by the words it shows, and mentions nothing ([[…]] in a page is only text); a PDF article by its PDF's
 * words, and mentions nothing either
 */
export function indexArticle(db: Database.Database, a: Pick<Article, "id" | "title" | "body" | "format">): void {
  const fixed = a.format === "html" || a.format === "pdf";
  writeLinks(db, { id: a.id, text: fixed ? "" : a.body, data: null });
  writeSearch(db, { id: a.id, text: `${a.title}\n${fixed ? articleWords({ body: a.body, format: a.format }) : a.body}` });
}

/**
 * one table, three views (docs/superpowers/specs/2026-11-24-inbox-articles-design.md 3.3): the articles of 文件, the
 * articles still in the inbox, and either one for the work done the same in both (translating, transcribing)
 */
export function createSqliteArticleStores(db: Database.Database, opts: { history?: boolean } = {}): {
  articles: ArticleRepository; inbox: InboxArticleRepository; any: AnyArticleRepository;
  /** none with { history: false } (the trial) */
  history?: ArticleHistoryRepository;
} {
  // 文章的版本歷史: what an article of 文件 (markdown) said before a write that changes its words
  const history = opts.history === false ? undefined : createSqliteArticleHistory(db);
  const keepBefore = (a: Article, cause: ArticleVersionCause) => {
    if (!history) return;
    const before = select.get(a.id);
    if (!before || before.format === "html" || (before.title === a.title && before.body === a.body)) return;
    history.keep({ id: before.id, title: before.title, body: before.body, updatedAt: before.updated_at }, cause, a.updatedAt);
  };
  const select = db.prepare<[string], ArticleRow>(`SELECT ${READ_COLUMNS} FROM articles WHERE id = ? AND deleted = 0 AND ${IN_DOCS}`);
  const selectHeld = db.prepare<[string], ArticleRow>(`SELECT ${READ_COLUMNS} FROM articles WHERE id = ? AND deleted = 0 AND inbox_since IS NOT NULL`);
  const selectAny = db.prepare<[string], ArticleRow>(`SELECT ${READ_COLUMNS} FROM articles WHERE id = ? AND deleted = 0`);
  const byKey = db.prepare<[string], ArticleRow>(`SELECT ${ARTICLE_COLUMNS} FROM articles WHERE inbox_key = ? AND deleted = 0 AND inbox_since IS NOT NULL`);
  const bySource = db.prepare<[string], ArticleRow>(`SELECT ${ARTICLE_COLUMNS} FROM articles WHERE source_url = ? AND deleted = 0
    ORDER BY created_at, rowid LIMIT 1`);
  const insert = db.prepare(`INSERT INTO articles (${ARTICLE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  // an article of 文件 is written as one: whatever it says, it is not put back in the inbox
  const update = db.prepare(`UPDATE articles SET title = ?, folder_id = ?, body = ?, source_url = ?, audio_url = ?, published_on = ?, summary = ?, format = ?, version = ?, updated_at = ?,
    brief = ? WHERE id = ? AND ${IN_DOCS}`);
  const writeBrief = db.prepare("UPDATE articles SET summary = ?, brief = ? WHERE id = ? AND deleted = 0");
  const writeSections = db.prepare("UPDATE articles SET brief_sections = ? WHERE id = ? AND deleted = 0");
  const writeClipNote = db.prepare("UPDATE articles SET clip_note = ? WHERE id = ?");
  const dropClipNote = db.prepare("UPDATE articles SET clip_note = NULL WHERE id = ? AND deleted = 0 AND clip_note IS NOT NULL");
  const updateHeld = db.prepare(`UPDATE articles SET title = ?, body = ?, source_url = ?, audio_url = ?, format = ?, version = ?, updated_at = ?,
    inbox_since = ?, inbox_source = ?, inbox_key = ?, translated_at = ?, inbox_skipped_at = ?
    WHERE id = ? AND inbox_since IS NOT NULL`);
  // one sent in notes when it was kept and under what name (schema v63: 存網址的「全部」); one an entry fetched does not
  const keep = db.prepare(`UPDATE articles SET folder_id = ?, inbox_kept_at = CASE WHEN ${FETCHED} THEN NULL ELSE ? END,
    inbox_kept_source = CASE WHEN ${FETCHED} THEN NULL ELSE inbox_source END,
    inbox_since = NULL, inbox_source = NULL, inbox_key = NULL, inbox_skipped_at = NULL
    WHERE id = ? AND inbox_since IS NOT NULL`);
  // an article kept in 文件 meanwhile stays there: only one still in the inbox has its thirty days moved
  const updateText = db.prepare(`UPDATE articles SET title = ?, body = ?, version = ?, updated_at = ?, translated_at = ?,
    inbox_since = CASE WHEN inbox_since IS NULL THEN NULL ELSE COALESCE(?, inbox_since) END WHERE id = ?`);
  // and its feed entries' with it: the entry leaves the inbox with its article
  const entriesFetched = db.prepare("UPDATE feed_items SET fetched_at = ? WHERE article_id = ?");
  const softDelete = db.prepare(`UPDATE articles SET deleted = 1, updated_at = ?, deleted_at = ? WHERE id = ? AND deleted = 0 AND ${IN_DOCS}`);
  const titleOf = db.prepare<[string], { title: string }>("SELECT title FROM articles WHERE id = ?");
  const playedOf = db.prepare<[string], { seconds: number }>("SELECT seconds FROM article_played WHERE article_id = ?");
  const writePlayed = db.prepare(`INSERT INTO article_played (article_id, seconds, updated_at) VALUES (?, ?, ?)
    ON CONFLICT (article_id) DO UPDATE SET seconds = excluded.seconds, updated_at = excluded.updated_at`);
  const dropPlayed = db.prepare("DELETE FROM article_played WHERE article_id = ?");
  const setPdf = db.prepare("UPDATE articles SET pdf_id = ? WHERE id = ?");
  const placeOf = db.prepare<[string], { page: number; offset: number }>("SELECT page, offset FROM article_pdf_places WHERE article_id = ?");
  const writePlace = db.prepare(`INSERT INTO article_pdf_places (article_id, page, offset, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (article_id) DO UPDATE SET page = excluded.page, offset = excluded.offset, updated_at = excluded.updated_at`);
  const hardDelete = db.prepare("DELETE FROM articles WHERE id = ? AND inbox_since IS NOT NULL");
  const letGoOfEntry = db.prepare("UPDATE feed_items SET article_id = NULL WHERE article_id = ?");
  // a skipped one sent in waits thirty days from its skip (存網址的「全部」lists it, 移回收件匣 brings it back); one an
  // entry fetched goes after the grace (the entry is what 全部 lists)
  const expired = db.prepare<[number, number, number], string>(`SELECT id FROM articles WHERE deleted = 0 AND inbox_since IS NOT NULL
    AND ((inbox_skipped_at IS NULL AND inbox_since < ?)
      OR inbox_skipped_at < CASE WHEN ${FETCHED} THEN ? ELSE ? END) ORDER BY inbox_since, rowid`).pluck();
  // a highlight of it, a live element or article mentioning it (an article card's text is a mention of it)
  const pointed = db.prepare<[string, string], number>(`SELECT
    EXISTS (SELECT 1 FROM highlights WHERE doc_id = ? AND deleted = 0)
    OR EXISTS (SELECT 1 FROM element_links l WHERE l.to_id = ? AND l.type = 'mention'
      AND (EXISTS (SELECT 1 FROM elements e WHERE e.id = l.from_id AND e.deleted = 0)
        OR EXISTS (SELECT 1 FROM articles a WHERE a.id = l.from_id AND a.deleted = 0)))`).pluck();
  const row = (a: Article) => [a.title, a.folderId ?? null, a.body, a.sourceUrl ?? null, a.audioUrl ?? null,
    a.publishedOn ?? null, a.summary ?? null, a.format ?? null, a.version] as const;
  const inboxRow = (a: Article) => [a.inboxSince ?? null, a.inboxSource ?? null, a.inboxKey ?? null, a.translatedAt ?? null,
    a.inboxSkippedAt ?? null] as const;
  const withPlayed = (r: ArticleRow | undefined): Article | undefined => {
    if (!r) return undefined;
    const played = playedOf.get(r.id)?.seconds;
    const place = r.pdf_id ? placeOf.get(r.id) : undefined;
    const pdfPlace: PdfPlace | undefined = place && { page: place.page, ...(place.offset > 0 ? { offset: place.offset } : {}) };
    return { ...toArticle(r), ...(played ? { playedTo: played } : {}), ...(pdfPlace ? { pdfPlace } : {}) };
  };
  const savePlayed = (id: string, seconds: number, now: number) => {
    if (seconds > 0) writePlayed.run(id, seconds, now);
    else dropPlayed.run(id);
  };

  const articles: ArticleRepository = {
    list({ folderId }) {
      const where = folderId === undefined ? "" : folderId === null ? "AND folder_id IS NULL" : "AND folder_id = ?";
      return db.prepare<unknown[], Omit<ArticleRow, "body">>(`SELECT ${LIST_COLUMNS} FROM articles WHERE deleted = 0 AND ${IN_DOCS} ${where}
        ORDER BY updated_at DESC, rowid DESC`).all(...(folderId ? [folderId] : [])).map(toArticleItem);
    },

    get: (id) => withPlayed(select.get(id)),

    findBySourceUrl(url) {
      const r = bySource.get(url);
      return r && toArticle(r);
    },

    add(a) {
      insert.run(a.id, ...row(a), a.createdAt, a.updatedAt, null, null, null, a.translatedAt ?? null, null);
      if (a.pdfId) setPdf.run(a.pdfId, a.id);
      if (a.clipNote) writeClipNote.run(a.clipNote, a.id);
      indexArticle(db, a);
    },

    save(a, cause = "edit") {
      const renamed = titleOf.get(a.id)?.title !== a.title;
      keepBefore(a, cause);
      if (update.run(...row(a), a.updatedAt, a.brief && a.summary ? JSON.stringify(a.brief) : null, a.id).changes === 0) return;
      indexArticle(db, a);
      // its highlights are found by its title (and only that: each autosave of its body leaves them be)
      if (renamed) reindexHighlightsOf(db, a.id);
    },

    savePlayed,

    savePdfPlace: (id, place, now) => { writePlace.run(id, place.page, place.offset ?? 0, now); },

    remove(id, now) {
      if (softDelete.run(now, now, id).changes === 0) return false;
      unindexElement(db, id);
      reindexHighlightsOf(db, id);
      return true;
    },
  };

  const inbox: InboxArticleRepository = {
    get: (id) => withPlayed(selectHeld.get(id)),

    sentIn({ source }) {
      const which = source === undefined ? "" : source === null ? "AND inbox_source IS NULL" : "AND inbox_source = ?";
      return db.prepare<unknown[], Omit<ArticleRow, "body">>(`SELECT ${LIST_COLUMNS} FROM articles
        WHERE deleted = 0 AND inbox_since IS NOT NULL AND inbox_skipped_at IS NULL AND NOT ${FETCHED} ${which}
        ORDER BY inbox_since DESC, rowid DESC LIMIT ${INBOX_LIMIT}`)
        .all(...(typeof source === "string" ? [source] : [])).map((r) => ({ ...toArticleItem(r), ...inboxOf(r) }));
    },

    sentInCounts() {
      return db.prepare<[], { source: string | null; unread: number }>(`SELECT inbox_source AS source, COUNT(*) AS unread FROM articles
        WHERE deleted = 0 AND inbox_since IS NOT NULL AND inbox_skipped_at IS NULL AND NOT ${FETCHED}
        GROUP BY inbox_source ORDER BY inbox_source IS NOT NULL, inbox_source`).all();
    },

    byKey(key) {
      const r = byKey.get(key);
      return r && toArticle(r);
    },

    add(a) {
      if (a.inboxSince === undefined) throw new Error("not an inbox article");
      insert.run(a.id, a.title, null, a.body, a.sourceUrl ?? null, a.audioUrl ?? null, null, a.summary ?? null, a.format ?? null,
        a.version, a.createdAt, a.updatedAt, ...inboxRow(a));
      if (a.clipNote) writeClipNote.run(a.clipNote, a.id);
    },

    save(a) {
      if (a.inboxSince === undefined) throw new Error("not an inbox article");
      updateHeld.run(a.title, a.body, a.sourceUrl ?? null, a.audioUrl ?? null, a.format ?? null, a.version, a.updatedAt, ...inboxRow(a), a.id);
    },

    keep(a, now) {
      if (keep.run(a.folderId ?? null, now, a.id).changes === 0) return;
      indexArticle(db, a);
    },

    remove(id) {
      if (hardDelete.run(id).changes === 0) return;
      dropPlayed.run(id);
      letGoOfEntry.run(id);
      unindexElement(db, id);
    },

    expired: (before, skippedBefore) => expired.all(before, skippedBefore, before),

    handled({ state, source, since }) {
      const which = (column: string) => source === undefined ? "" : source === null ? `AND ${column} IS NULL` : `AND ${column} = ?`;
      const args = typeof source === "string" ? [source] : [];
      if (state === "skipped") {
        return db.prepare<unknown[], Omit<ArticleRow, "body">>(`SELECT ${LIST_COLUMNS} FROM articles
          WHERE deleted = 0 AND inbox_since IS NOT NULL AND inbox_skipped_at IS NOT NULL AND NOT ${FETCHED} ${which("inbox_source")}
          ORDER BY inbox_skipped_at DESC, rowid DESC LIMIT ${INBOX_LIMIT}`).all(...args)
          .map((r) => ({ ...toArticleItem(r), ...inboxOf(r), handledAt: r.inbox_skipped_at! }));
      }
      // kept, then deleted from 文件 (in the trash, or gone from it): it says so
      return db.prepare<unknown[], Omit<ArticleRow, "body"> & { inbox_kept_at: number; inbox_kept_source: string | null; deleted: number }>(
        `SELECT ${LIST_COLUMNS}, inbox_kept_at, inbox_kept_source, deleted FROM articles
        WHERE inbox_kept_at >= ? AND inbox_since IS NULL ${which("inbox_kept_source")}
        ORDER BY inbox_kept_at DESC, rowid DESC LIMIT ${INBOX_LIMIT}`).all(since, ...args)
        .map((r) => ({
          ...toArticleItem(r), ...(r.inbox_kept_source !== null ? { inboxSource: r.inbox_kept_source } : {}),
          handledAt: r.inbox_kept_at, ...(r.deleted ? { gone: true as const } : {}),
        }));
    },

    pointedAt: (id) => pointed.get(id, id) === 1,
  };

  const any: AnyArticleRepository = {
    get: (id) => withPlayed(selectAny.get(id)),
    save(a, cause = "other") {
      const renamed = titleOf.get(a.id)?.title !== a.title;
      keepBefore(a, cause);
      updateText.run(a.title, a.body, a.version, a.updatedAt, a.translatedAt ?? null, a.inboxSince ?? null, a.id);
      if (a.inboxSince !== undefined) entriesFetched.run(a.inboxSince, a.id);
      // what it is now, not what it was read as: it may have been kept in 文件 meanwhile
      const now = select.get(a.id);
      if (!now) return;
      indexArticle(db, a);
      if (renamed) reindexHighlightsOf(db, a.id);
    },
    setBrief: (id, summary, brief) => writeBrief.run(summary, JSON.stringify(brief), id).changes > 0,
    setBriefSections: (id, sections) => writeSections.run(sections ? JSON.stringify(sections) : null, id).changes > 0,
    dismissClipNote: (id) => dropClipNote.run(id).changes > 0,
  };

  return { articles, inbox, any, ...(history ? { history } : {}) };
}
