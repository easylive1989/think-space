import type Database from "better-sqlite3";
import type { UnusedFile, UnusedFileRepository } from "../../domain/repositories";
import { fileIdsIn } from "../../domain/trash";
import { droppedId } from "./backup-store";

/**
 * Every table that may name an image or video, and the columns it may name one in (as a link in markdown, a fileId in
 * an element's data, a cover). An architecture test checks that each table of the schema is here or in
 * NEVER_NAMES_FILES: a table added later must be sorted, or an image it names could go for good.
 */
export const FILE_NAMING_COLUMNS: Record<string, string[]> = {
  articles: ["title", "body", "pdf_id", "summary", "brief", "brief_sections", "clip_note"],
  article_translations: ["title", "body"],
  // 文章的版本歷史: an old version keeps what it showed (Paul, 2026-12-19)
  article_versions: ["title"],
  article_version_parts: ["text"],
  elements: ["text", "data"],
  spaces: ["cover_file_id"],
  books: ["cover_file_id"],
  listed_books: ["cover_file_id", "note"],
  excalidraw_library: ["items"],
  agent_jobs: ["text", "reply", "steps", "within", "detail"],
  agent_changes: ["before"],
  agent_proposals: ["content"],
  ai_jobs: ["text", "reply", "result", "placed"],
  notion_attached_files: ["file_id"],
  flashcards: ["front", "back"],
  flashcard_reviews: ["before"],
  highlights: ["quote", "locator"],
  passages: ["quote", "locator"],
};

/** which rows of a table count: an element deleted from a board not in the trash never comes back */
const ROWS: Record<string, string> = {
  elements: "deleted = 0 OR with_space = 1",
};

/** tables that never name an image or video */
export const NEVER_NAMES_FILES = [
  "activity", "agent_files", "agent_threads", "api_tokens", "article_pdf_places", "article_played", "book_categories", "connector_calls",
  "daily_reviews", "day_views", "element_links", "feed_groups", "feed_items", "feeds", "file_backups", "file_drops",
  "file_unused", "files", "folders", "html_pages", "meta", "news_items", "notion_pages", "oauth_clients", "oauth_connections",
  "outbox", "pdf_files", "recent_views", "review_chats", "search_docs", "space_groups", "todos", "videos",
];

const CHECKED_AT = "unused_files.checked_at";

/** 沒用到的圖片與影片 (domain/unused-files.ts): file_unused (schema v62) */
export function createSqliteUnusedFileRepository(db: Database.Database): UnusedFileRepository {
  const reads = Object.entries(FILE_NAMING_COLUMNS).map(([table, columns]) => db.prepare<[], string>(
    `SELECT ${columns.map((c) => `COALESCE(${c}, '')`).join(" || char(10) || ")} FROM ${table}${ROWS[table] ? ` WHERE ${ROWS[table]}` : ""}`,
  ).pluck());
  const getMeta = db.prepare<[], string>(`SELECT value FROM meta WHERE key = '${CHECKED_AT}'`).pluck();
  const putMeta = db.prepare(`INSERT INTO meta (key, value) VALUES ('${CHECKED_AT}', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  const stored = db.prepare<[], { kind: "image" | "video"; id: string; created_at: number }>(
    "SELECT 'image' AS kind, id, created_at FROM files UNION ALL SELECT 'video' AS kind, id, created_at FROM videos");
  const marks = db.prepare<[], { kind: string; id: string }>("SELECT kind, id FROM file_unused");
  const mark = db.prepare("INSERT INTO file_unused (kind, id, since) VALUES (?, ?, ?) ON CONFLICT (kind, id) DO NOTHING");
  const unmark = db.prepare("DELETE FROM file_unused WHERE kind = ? AND id = ?");
  const listed = db.prepare<[], { kind: "image" | "video"; id: string; since: number; bytes: number; width: number | null; height: number | null; format: string | null }>(
    `SELECT u.kind, u.id, u.since, f.bytes, f.width, f.height, NULL AS format FROM file_unused u JOIN files f ON u.kind = 'image' AND f.id = u.id
     UNION ALL SELECT u.kind, u.id, u.since, v.bytes, NULL, NULL, v.format FROM file_unused u JOIN videos v ON u.kind = 'video' AND v.id = u.id
     ORDER BY 3 DESC, 2`);
  const before = db.prepare<[number], string>("SELECT id FROM file_unused WHERE since < ? ORDER BY since, id").pluck();
  const markOf = db.prepare<[string], { kind: "image" | "video" }>("SELECT kind FROM file_unused WHERE id = ?");
  const videoFormat = db.prepare<[string], string>("SELECT format FROM videos WHERE id = ?").pluck();
  const dropImage = db.prepare("DELETE FROM files WHERE id = ?");
  const dropVideo = db.prepare("DELETE FROM videos WHERE id = ?");
  const unqueue = db.prepare("DELETE FROM file_backups WHERE kind = ? AND id = ?");
  const dropped = db.prepare("INSERT INTO file_drops (kind, id, dropped_at) VALUES (?, ?, ?) ON CONFLICT (kind, id) DO NOTHING");

  // what names one file now: every table but the old versions of articles (instr, as the trash's usedElsewhere)
  const OLD_VERSIONS = new Set(["article_versions", "article_version_parts"]);
  const namesNow = db.prepare<{ id: string }, number>(`SELECT ${Object.entries(FILE_NAMING_COLUMNS)
    .filter(([table]) => !OLD_VERSIONS.has(table))
    .map(([table, columns]) => `EXISTS (SELECT 1 FROM ${table} WHERE ${ROWS[table] ? `(${ROWS[table]}) AND ` : ""}(${
      columns.map((c) => `instr(COALESCE(${c}, ''), @id)`).join(" OR ")}))`).join(" OR ")}`).pluck();
  const imageThere = db.prepare<[string], number>("SELECT 1 FROM files WHERE id = ?").pluck();

  const drop = (kind: "image" | "video", id: string, now: number): boolean => {
    unmark.run(kind, id);
    if (kind === "image") {
      if (dropImage.run(id).changes === 0) return false;
      unqueue.run("image", id);
      dropped.run("image", droppedId({ kind: "image", id }), now);
      return true;
    }
    const format = videoFormat.get(id);
    if (format === undefined) return false;
    dropVideo.run(id);
    unqueue.run("video", id);
    dropped.run("video", droppedId({ kind: "video", id, format }), now);
    return true;
  };
  const kindOf = (id: string): "image" | "video" | undefined =>
    imageThere.get(id) ? "image" : videoFormat.get(id) !== undefined ? "video" : undefined;

  /** every id anything names: the whole account read once */
  function named(): Set<string> {
    const ids = new Set<string>();
    for (const read of reads) for (const words of read.iterate()) for (const id of fileIdsIn(words)) ids.add(id);
    return ids;
  }

  return {
    checkedAt() {
      const v = getMeta.get();
      return v === undefined ? null : Number(v);
    },

    check(now, uploadedBefore) {
      const ids = named();
      const there = new Set<string>();
      for (const f of stored.all()) {
        there.add(`${f.kind}:${f.id}`);
        if (f.created_at < uploadedBefore && !ids.has(f.id)) mark.run(f.kind, f.id, now);
      }
      // named again, or gone some other way
      for (const m of marks.all()) if (ids.has(m.id) || !there.has(`${m.kind}:${m.id}`)) unmark.run(m.kind, m.id);
      putMeta.run(String(now));
    },

    list: () => listed.all().map((r): UnusedFile => ({
      kind: r.kind, id: r.id, since: r.since, bytes: r.bytes,
      ...(r.width !== null && r.height !== null ? { width: r.width, height: r.height } : {}),
      ...(r.format !== null ? { format: r.format } : {}),
    })),

    markedBefore: (at) => before.all(at),

    purge(ids, now) {
      if (ids.length === 0) return 0;
      const names = named();
      let n = 0;
      for (const id of new Set(ids)) {
        const m = markOf.get(id);
        if (!m) continue;
        if (names.has(id)) { unmark.run(m.kind, id); continue; }
        if (drop(m.kind, id, now)) n++;
      }
      return n;
    },

    kindOf,

    usedNow: (id) => namesNow.get({ id }) === 1,

    remove(id, now) {
      const kind = kindOf(id);
      if (!kind) return "missing";
      if (namesNow.get({ id }) === 1) return "in_use";
      return drop(kind, id, now) ? "removed" : "missing";
    },
  };
}
