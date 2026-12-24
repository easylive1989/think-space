import type Database from "better-sqlite3";
import { INBOX_LIMIT } from "@think/shared";
import type { FeedInboxItem, InboxRepository, InboxState, StoredInboxItem } from "../../domain/repositories";

interface ItemRow {
  id: string; guid: string; feed_id: string; feed_title: string; url: string; title: string; summary: string;
  published_at: number | null; fetched_at: number; state: InboxState; article_id: string | null;
  audio_url: string | null; duration_sec: number | null; image_url: string | null; handled_at: number | null;
  /** its article while it is still in the inbox */
  held_id: string | null; held_title: string | null; held_since: number | null; held_translated: number | null; held_format: string | null;
  held_audio: string | null; held_updated: number | null; held_transcript: number | null;
  /** its article once in 文件 */
  kept_id: string | null;
}

const toItem = (r: ItemRow): FeedInboxItem => ({
  id: r.id, origin: "feed", feedId: r.feed_id, feedTitle: r.feed_title, url: r.url, title: r.title, summary: r.summary,
  ...(r.published_at !== null ? { publishedAt: r.published_at } : {}), fetchedAt: r.fetched_at,
  ...(r.audio_url ? { audio: r.duration_sec ? { durationSec: r.duration_sec } : {} } : {}),
  ...(r.image_url ? { image: r.image_url } : {}),
  ...(r.held_id !== null && r.held_since !== null ? {
    article: {
      id: r.held_id, title: r.held_title ?? r.title, inboxSince: r.held_since,
      ...(r.held_translated !== null ? { translatedAt: r.held_translated } : {}),
      ...(r.held_format === "html" ? { format: "html" as const } : {}),
      ...(r.held_audio ? { audio: true as const } : {}),
      ...(r.held_transcript ? { transcript: true as const } : {}),
      ...(r.held_updated !== null ? { updatedAt: r.held_updated } : {}),
    },
  } : {}),
});

/**
 * whether a podcast's article (h) has its transcript yet: the "## Transcript" heading the server writes (transcriptMarkdown)
 * and a YouTube clip has; read in SQL, not shared's hasTranscript, so that a list of the inbox does not read whole bodies
 */
const TRANSCRIPT_SQL = `(h.audio_url IS NOT NULL AND (instr(h.body, char(10) || '## Transcript' || char(10)) > 0
  OR substr(h.body, 1, 14) = '## Transcript' || char(10)))`;

const ITEM_SELECT = `SELECT i.id, i.guid, i.feed_id, f.title AS feed_title, i.url, i.title, i.summary, i.published_at, i.fetched_at,
  i.state, i.article_id, i.audio_url, i.duration_sec, i.image_url, i.handled_at,
  h.id AS held_id, h.title AS held_title, h.inbox_since AS held_since, h.translated_at AS held_translated, h.format AS held_format,
  h.audio_url AS held_audio, h.updated_at AS held_updated, ${TRANSCRIPT_SQL} AS held_transcript, k.id AS kept_id
  FROM feed_items i JOIN feeds f ON f.id = i.feed_id AND f.deleted = 0
  LEFT JOIN articles h ON h.id = i.article_id AND h.deleted = 0 AND h.inbox_since IS NOT NULL
  LEFT JOIN articles k ON k.id = i.article_id AND k.deleted = 0 AND k.inbox_since IS NULL`;
/** an entry's article still in the inbox (not kept, not deleted) */
const HELD = "EXISTS (SELECT 1 FROM articles a WHERE a.id = feed_items.article_id AND a.deleted = 0 AND a.inbox_since IS NOT NULL)";

const stored = (r: ItemRow): StoredInboxItem => ({
  ...toItem(r), guid: r.guid, state: r.state, ...(r.article_id ? { articleId: r.article_id } : {}),
  ...(r.audio_url ? { audioUrl: r.audio_url } : {}),
});

/** the inbox: entries the subscriptions brought in, and how each feed was last fetched */
export function createSqliteInboxRepository(db: Database.Database): InboxRepository {
  const state = db.prepare<[string], { fetched_at: number | null; etag: string | null; last_modified: string | null; last_error: string | null }>(
    "SELECT fetched_at, etag, last_modified, last_error FROM feeds WHERE id = ?");
  const record = db.prepare("UPDATE feeds SET fetched_at = ?, last_error = ? WHERE id = ?");
  const version = db.prepare("UPDATE feeds SET etag = ?, last_modified = ? WHERE id = ?");
  const seen = db.prepare("UPDATE feed_items SET seen_at = ? WHERE feed_id = ? AND guid = ?");
  const insert = db.prepare(`INSERT INTO feed_items (id, feed_id, guid, url, title, summary, published_at, fetched_at, seen_at,
    audio_url, duration_sec, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  // an entry brought in before podcasts were read (or before the feed gave its audio) gets them once
  const fillAudio = db.prepare(`UPDATE feed_items SET audio_url = ?, duration_sec = COALESCE(duration_sec, ?)
    WHERE feed_id = ? AND guid = ? AND audio_url IS NULL`);
  // and an entry brought in before pictures were read gets its picture once
  const fillImage = db.prepare("UPDATE feed_items SET image_url = ? WHERE feed_id = ? AND guid = ? AND image_url IS NULL");

  return {
    fetchState(feedId) {
      const r = state.get(feedId);
      return {
        ...(r?.fetched_at != null ? { fetchedAt: r.fetched_at } : {}), ...(r?.etag ? { etag: r.etag } : {}),
        ...(r?.last_modified ? { lastModified: r.last_modified } : {}), ...(r?.last_error ? { lastError: r.last_error } : {}),
      };
    },

    recordFetch(feedId, s) {
      record.run(s.fetchedAt, s.error ?? null, feedId);
      if (s.version) version.run(s.version.etag ?? null, s.version.lastModified ?? null, feedId);
    },

    touchEntries(feedId, now) {
      db.prepare("UPDATE feed_items SET seen_at = ? WHERE feed_id = ?").run(now, feedId);
    },

    addEntries(feedId, entries, now, fresh, newId) {
      let added = 0;
      db.transaction(() => {
        for (const e of entries) {
          if (seen.run(now, feedId, e.guid).changes > 0) {
            if (e.audio) fillAudio.run(e.audio.url, e.durationSec ?? null, feedId, e.guid);
            if (e.image) fillImage.run(e.image, feedId, e.guid);
            continue;
          }
          if (!fresh(e)) continue;
          insert.run(newId(), feedId, e.guid, e.url, e.title, e.summary, e.publishedAt ?? null, now, now,
            e.audio?.url ?? null, e.audio ? e.durationSec ?? null : null, e.image ?? null);
          added++;
        }
      })();
      return added;
    },

    everything() {
      return db.prepare<[], ItemRow>(`${ITEM_SELECT} ORDER BY i.fetched_at, i.rowid`).all().map((r) => {
        // an article still in the inbox is not part of the export
        const { article: _, ...item } = toItem(r);
        return { ...item, state: r.state as InboxState };
      });
    },
    inbox({ since, feedId }) {
      return db.prepare<unknown[], ItemRow>(`${ITEM_SELECT} WHERE i.state = 'new' AND i.fetched_at >= ?
        ${feedId ? "AND i.feed_id = ?" : ""} ORDER BY COALESCE(i.published_at, i.fetched_at) DESC, i.rowid DESC LIMIT ${INBOX_LIMIT}`)
        .all(since, ...(feedId ? [feedId] : [])).map(toItem);
    },

    unreadCounts(since) {
      const rows = db.prepare<[number], { feed_id: string; n: number }>(`SELECT feed_id, COUNT(*) AS n FROM feed_items
        WHERE state = 'new' AND fetched_at >= ? GROUP BY feed_id`).all(since);
      return new Map(rows.map((r) => [r.feed_id, r.n]));
    },

    get(id) {
      const r = db.prepare<[string], ItemRow>(`${ITEM_SELECT} WHERE i.id = ?`).get(id);
      return r && stored(r);
    },

    entriesOf(articleId) {
      return db.prepare<[string], ItemRow>(`${ITEM_SELECT} WHERE i.article_id = ?`).all(articleId).map(stored);
    },

    heldArticlesOf(feedId) {
      return db.prepare<[string], string>(`SELECT article_id FROM feed_items WHERE feed_id = ? AND ${HELD}`).pluck().all(feedId);
    },

    attachArticle(id, articleId, now) {
      db.prepare("UPDATE feed_items SET article_id = ?, fetched_at = ? WHERE id = ?").run(articleId, now, id);
    },

    setState(id, s, now, articleId) {
      db.prepare("UPDATE feed_items SET state = ?, handled_at = ?, article_id = COALESCE(?, article_id) WHERE id = ?")
        .run(s, s === "new" ? null : now, articleId ?? null, id);
    },

    handled({ state: s, feedId }) {
      return db.prepare<unknown[], ItemRow>(`${ITEM_SELECT} WHERE i.state = ? ${feedId ? "AND i.feed_id = ?" : ""}
        ORDER BY COALESCE(i.handled_at, i.fetched_at) DESC, i.rowid DESC LIMIT ${INBOX_LIMIT}`)
        .all(s, ...(feedId ? [feedId] : []))
        .map((r) => ({
          ...toItem(r), ...(r.handled_at !== null ? { handledAt: r.handled_at } : {}),
          ...(s === "saved" && r.kept_id ? { articleId: r.kept_id } : {}),
          // kept, then deleted from 文件 (not back in the inbox either): it says so rather than 已放到文件
          ...(s === "saved" && r.article_id && !r.kept_id && !r.held_id ? { articleGone: true as const } : {}),
        }));
    },

    restore(id, now) {
      return db.prepare("UPDATE feed_items SET state = 'new', handled_at = NULL, fetched_at = ? WHERE id = ? AND state = 'skipped'")
        .run(now, id).changes > 0;
    },

    skipAll(feedId, now) {
      return db.prepare(`UPDATE feed_items SET state = 'skipped', handled_at = ? WHERE feed_id = ? AND state = 'new' AND NOT ${HELD}`)
        .run(now, feedId).changes;
    },

    removeForFeed(feedId) {
      db.prepare("DELETE FROM feed_items WHERE feed_id = ?").run(feedId);
    },

    prune(seenBefore) {
      // one fetched as an article still in the inbox leaves with it (the article's own thirty days)
      return db.prepare(`DELETE FROM feed_items WHERE seen_at < ? AND NOT ${HELD}`).run(seenBefore).changes;
    },
  };
}
