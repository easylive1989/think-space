import type Database from "better-sqlite3";
import { INBOX_DAYS, highlightLabel, isSpaceKind, type EbookProgress, type HighlightDoc } from "@think/shared";
import { DEFAULT_REVIEW_SETTINGS, emptyActivity, type DayActivity, type ReviewSettings, type View } from "../../domain/day-activity";
import type { DayActivityStore, ReviewChatStore } from "../../domain/repositories";
import { wasRead, type Readable } from "../../domain/reading";
import type { ReviewChat, ReviewChatState } from "../../domain/review-chat";

const DAY_MS = 86_400_000;
/** a section lists at most this many (what a day could open is far fewer) */
const MAX = 500;

const percentOf = (progress: string | null): number | undefined => {
  if (!progress) return undefined;
  try {
    const f = (JSON.parse(progress) as EbookProgress).fraction;
    return typeof f === "number" && Number.isFinite(f) ? Math.round(Math.min(1, Math.max(0, f)) * 100) : undefined;
  } catch {
    return undefined;
  }
};

/** what each day had: cross-table reads in SQL, as the card wall's */
export function createSqliteDayActivityStore(db: Database.Database): DayActivityStore {
  // the reviews written into the inbox every morning until 2026-12-25 (ADR 0102; nothing writes the table any more):
  // those still kept are not something the owner did that day
  const reviewIds = "SELECT article_id FROM daily_reviews WHERE article_id IS NOT NULL";
  // 和 AI 一起回顧's note as the AI wrote it: not something the owner did that day (once they
  // change it, it is theirs). Without this a review alone would make the next day's
  const aiNotes = "SELECT c.note_id FROM review_chats c JOIN articles n ON n.id = c.note_id WHERE n.version <= c.note_version";
  const article = db.prepare<[string], { inbox_since: number | null; pdf_id: string | null }>(
    `SELECT inbox_since, pdf_id FROM articles WHERE id = ? AND deleted = 0 AND id NOT IN (${reviewIds})`);
  const isReview = db.prepare<[string], { n: number }>(`SELECT 1 AS n FROM daily_reviews WHERE article_id = ?`);
  const book = db.prepare<[string], { progress: string | null }>("SELECT progress FROM books WHERE id = ? AND deleted = 0");
  const space = db.prepare<[string], { n: number }>(
    "SELECT 1 AS n FROM spaces WHERE id = ? AND deleted = 0 AND (kind IS NULL OR kind <> 'cards')");
  const insert = db.prepare(`INSERT OR IGNORE INTO day_views (day, kind, subject, at, in_inbox, book_from) VALUES (?, ?, ?, ?, ?, ?)`);
  const bodyOf = db.prepare<[string], string>("SELECT body FROM articles WHERE id = ?").pluck();
  const soFar = db.prepare<[string, string, string], { seconds: number | null; reach: number | null; reach_from: number | null; read_at: number | null }>(
    "SELECT seconds, reach, reach_from, read_at FROM day_views WHERE day = ? AND kind = ? AND subject = ?");
  const readOn = db.prepare("UPDATE day_views SET seconds = ?, reach = ?, reach_from = ?, read_at = ? WHERE day = ? AND kind = ? AND subject = ?");
  /** what the day had of it with this added, and when that first came to having read it */
  const addTo = ({ day, kind, id, at, seconds = 0, reach, from: openedAt, length, edited }: View & { day: string; at: number }, what: () => Readable) => {
    const was = soFar.get(day, kind, id)!;
    const total = (was.seconds ?? 0) + seconds;
    const furthest = reach === undefined ? was.reach : Math.max(was.reach ?? 0, reach);
    const from = was.reach_from ?? openedAt ?? reach ?? null;
    const read = was.read_at ?? (wasRead(what(), {
      seconds: total, edited, length, ...(furthest !== null ? { reach: furthest } : {}), ...(from !== null ? { from } : {}),
    }) ? at : null);
    readOn.run(total, furthest, from, read, day, kind, id);
  };
  // really read (domain/reading.ts), opened before that was kept (schema v66), or highlighted that day
  const countsAsRead = `(v.read_at IS NOT NULL OR v.seconds IS NULL OR EXISTS (SELECT 1 FROM highlights h
      WHERE h.doc_id = v.subject AND h.doc_kind = v.kind AND h.deleted = 0 AND h.created_at >= ? AND h.created_at < ?))`;

  const folders = db.prepare<[], { id: string; name: string; parent_id: string | null }>(
    "SELECT id, name, parent_id FROM folders WHERE deleted = 0");
  // an inbox article deleted since (schema v61's trigger kept what it was); one of 文件 in the trash is left out
  const viewedArticles = db.prepare<[string, number, number], {
    id: string; title: string; folder_id: string | null; inbox_since: number | null; inbox_skipped_at: number | null; in_inbox: number;
    gone: number; gone_url: string | null; gone_skipped: number | null;
  }>(`SELECT v.subject AS id, COALESCE(a.title, v.gone_title) AS title, a.folder_id, a.inbox_since, a.inbox_skipped_at, v.in_inbox,
      a.id IS NULL AS gone, v.gone_url, v.gone_skipped FROM day_views v
    LEFT JOIN articles a ON a.id = v.subject AND a.deleted = 0
    WHERE v.day = ? AND v.kind = 'article' AND ${countsAsRead} AND (a.id IS NOT NULL OR v.gone_title IS NOT NULL)
      AND v.subject NOT IN (${reviewIds}) AND v.subject NOT IN (${aiNotes}) ORDER BY v.at, v.subject LIMIT ${MAX}`);
  const viewedBooks = db.prepare<[string, number, number], { id: string; title: string; progress: string | null; book_from: number | null }>(
    `SELECT b.id, COALESCE((SELECT l.title FROM listed_books l WHERE l.book_id = b.id AND l.deleted = 0), b.title) AS title,
      b.progress, v.book_from FROM day_views v JOIN books b ON b.id = v.subject AND b.deleted = 0
    WHERE v.day = ? AND v.kind = 'book' AND ${countsAsRead} ORDER BY v.at, v.subject LIMIT ${MAX}`);
  const viewedSpaces = db.prepare<[string, number, number], { id: string; name: string; kind: string | null }>(
    `SELECT s.id, s.name, s.kind FROM day_views v JOIN spaces s ON s.id = v.subject AND s.deleted = 0
    WHERE v.day = ? AND v.kind = 'space' AND ${countsAsRead} AND (s.kind IS NULL OR s.kind <> 'cards') ORDER BY v.at, v.subject LIMIT ${MAX}`);
  const highlights = db.prepare<[number, number], {
    id: string; quote: string; doc_kind: string | null; doc_id: string | null; location_label: string | null; source: string | null;
    doc_title: string | null; doc_deleted: number | null;
  }>(`SELECT h.id, h.quote, h.doc_kind, h.doc_id, h.location_label, h.source,
      CASE h.doc_kind
        WHEN 'book' THEN COALESCE((SELECT l.title FROM listed_books l WHERE l.book_id = h.doc_id AND l.deleted = 0), b.title)
        WHEN 'article' THEN a.title END AS doc_title,
      CASE h.doc_kind WHEN 'book' THEN b.deleted WHEN 'article' THEN a.deleted END AS doc_deleted
    FROM highlights h
    LEFT JOIN books b ON h.doc_kind = 'book' AND b.id = h.doc_id
    LEFT JOIN articles a ON h.doc_kind = 'article' AND a.id = h.doc_id
    WHERE h.deleted = 0 AND h.created_at >= ? AND h.created_at < ? ORDER BY h.created_at, h.id LIMIT 1000`);
  // a note: an article of 文件 with no address (a markdown one), made there, or kept from the inbox and edited since
  const notes = db.prepare<[number, number, number, number], { id: string; title: string; created_at: number; kept_version: number | null }>(
    `SELECT id, title, created_at, kept_version FROM articles
    WHERE deleted = 0 AND inbox_since IS NULL AND source_url IS NULL AND format IS NULL AND id NOT IN (${reviewIds}) AND id NOT IN (${aiNotes})
      AND (kept_version IS NULL OR version > kept_version)
      AND ((created_at >= ? AND created_at < ?) OR (updated_at >= ? AND updated_at < ?))
    ORDER BY created_at, id LIMIT ${MAX}`);
  const forget = db.prepare("DELETE FROM day_views WHERE day < ?");
  const readSettings = db.prepare<[], string>("SELECT value FROM meta WHERE key = 'review.settings'").pluck();
  const writeSettings = db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('review.settings', ?)");

  return {
    settings(): ReviewSettings {
      try {
        // saved before 2026-12-25 it had enabled (the review made every morning) too: off, nothing was asked nor remembered
        const v = JSON.parse(readSettings.get() ?? "null") as { invite?: unknown; enabled?: unknown } | null;
        if (v) return { invite: v.invite !== false && v.enabled !== false };
      } catch { /* the default */ }
      return { ...DEFAULT_REVIEW_SETTINGS };
    },

    saveSettings(s) {
      writeSettings.run(JSON.stringify({ invite: s.invite }));
    },

    record(view) {
      const { day, kind, id, at } = view;
      // opened on this day before what was read was kept (v66): it counts as it is
      if (soFar.get(day, kind, id)?.seconds === null) return true;
      if (kind === "article") {
        const a = article.get(id);
        if (!a) return !!isReview.get(id);
        insert.run(day, kind, id, at, a.inbox_since !== null ? 1 : 0, null);
        addTo(view, () => (a.pdf_id !== null ? { kind, paged: true } : { kind, paged: false, body: bodyOf.get(id) ?? "" }));
        return true;
      }
      if (kind === "book") {
        const b = book.get(id);
        if (!b) return false;
        const from = percentOf(b.progress);
        insert.run(day, kind, id, at, 0, from ?? null);
        addTo(view, () => ({ kind }));
        return true;
      }
      if (!space.get(id)) return false;
      insert.run(day, kind, id, at, 0, null);
      addTo(view, () => ({ kind }));
      return true;
    },

    activity(day, [start, end], now): DayActivity {
      const byId = new Map(folders.all().map((f) => [f.id, f]));
      const pathOf = (id: string | null): string => {
        const names: string[] = [];
        const seen = new Set<string>();
        for (let f = id ? byId.get(id) : undefined; f && !seen.has(f.id); f = f.parent_id ? byId.get(f.parent_id) : undefined) {
          seen.add(f.id);
          names.unshift(f.name);
        }
        return names.join(" / ");
      };
      const activity = emptyActivity(day);
      activity.articles = viewedArticles.all(day, start, end).map((r) => ({
        id: r.id, title: r.title,
        place: r.gone === 1
          ? { kind: "gone" as const, skipped: r.gone_skipped === 1, ...(r.gone_url ? { url: r.gone_url } : {}) }
          : r.inbox_since !== null
          ? { kind: "inbox" as const, skipped: r.inbox_skipped_at !== null, daysLeft: Math.max(0, Math.ceil((r.inbox_since + INBOX_DAYS * DAY_MS - now) / DAY_MS)) }
          : { kind: "docs" as const, folderPath: pathOf(r.folder_id), kept: r.in_inbox === 1 },
      }));
      activity.books = viewedBooks.all(day, start, end).map((r) => {
        const percent = percentOf(r.progress);
        return {
          id: r.id, title: r.title,
          ...(percent !== undefined ? { percent } : {}),
          ...(r.book_from !== null ? { fromPercent: r.book_from } : {}),
        };
      });
      activity.spaces = viewedSpaces.all(day, start, end).map((r) => ({ id: r.id, name: r.name, ...(isSpaceKind(r.kind) ? { kind: r.kind } : {}) }));
      activity.highlights = highlights.all(start, end).map((r) => {
        const doc: HighlightDoc | undefined = r.doc_kind === "book" || r.doc_kind === "article" ? { kind: r.doc_kind, id: r.doc_id! } : undefined;
        const source = doc && r.doc_title !== null ? { title: r.doc_title, deleted: r.doc_deleted === 1 } : undefined;
        return {
          id: r.id, quote: r.quote,
          label: highlightLabel({ quote: r.quote, where: r.location_label ?? "", source: r.source ?? undefined, ...(doc ? { doc } : {}) }, source),
        };
      });
      activity.notes = notes.all(start, end, start, end).map((r) => ({ id: r.id, title: r.title, made: r.kept_version === null && r.created_at >= start && r.created_at < end }));
      return activity;
    },

    forgetBefore(day) { forget.run(day); },
  };
}

/** 和 AI 一起回顧's days (schema v65; its todos v70) */
export function createSqliteReviewChatStore(db: Database.Database): ReviewChatStore {
  const read = db.prepare<[string], { state: string; planned: number | null; note_id: string | null; note_version: number | null; todos: string | null }>(
    "SELECT state, planned, note_id, note_version, todos FROM review_chats WHERE day = ?");
  // (not REPLACE: a column of a newer release, after a rollback, keeps what it has)
  const write = db.prepare(`INSERT INTO review_chats (day, state, planned, note_id, note_version, todos, at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(day) DO UPDATE SET state = excluded.state, planned = excluded.planned, note_id = excluded.note_id, note_version = excluded.note_version, todos = excluded.todos, at = excluded.at`);
  const states = new Set<string>(["started", "done", "dismissed"]);
  return {
    chat(day) {
      const r = read.get(day);
      if (!r || !states.has(r.state)) return undefined;
      return {
        state: r.state as ReviewChatState,
        ...(r.planned !== null ? { planned: r.planned } : {}),
        ...(r.note_id !== null ? { noteId: r.note_id } : {}),
        ...(r.note_version !== null ? { noteVersion: r.note_version } : {}),
        ...(r.todos !== null ? JSON.parse(r.todos) as Pick<ReviewChat, "offer" | "settled" | "asks"> : {}),
      };
    },
    put(day, chat, now) {
      const { offer, settled, asks } = chat;
      write.run(day, chat.state, chat.planned ?? null, chat.noteId ?? null, chat.noteVersion ?? null, offer || settled || asks ? JSON.stringify({ offer, settled, asks }) : null, now);
    },
  };
}
