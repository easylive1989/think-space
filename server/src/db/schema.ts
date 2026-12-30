import { dropStoredAiKeys } from "./stored-keys";
import type Database from "better-sqlite3";
import { writeLinks } from "../infrastructure/sqlite/links-writer";
import { writeSearch } from "../search/index-writer";
import { indexArticle } from "../infrastructure/sqlite/article-repository";
import { unindexElement } from "../infrastructure/sqlite/element-index";
import { highlightIndexText } from "../domain/highlight";
import { plainSticky, taipeiDayOf } from "@think/shared";

/** MIGRATIONS[i] upgrades a database to schema version i + 1. Never edit a released entry; append. */
export const MIGRATIONS: (string | ((db: Database.Database) => void))[] = [
  `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS spaces (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, is_public INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS elements (
  id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id), kind TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '', data TEXT NOT NULL, version INTEGER NOT NULL,
  updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS elements_by_space ON elements(space_id) WHERE deleted = 0;
CREATE TABLE IF NOT EXISTS outbox (
  entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, changed_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT,
  PRIMARY KEY (entity_type, entity_id));
INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', '1');
`,
  `
ALTER TABLE outbox ADD COLUMN seq INTEGER NOT NULL DEFAULT 1;
ALTER TABLE outbox ADD COLUMN next_attempt_at INTEGER NOT NULL DEFAULT 0;
CREATE TABLE notion_pages (
  entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, page_id TEXT NOT NULL,
  PRIMARY KEY (entity_type, entity_id));
`,
  `
ALTER TABLE outbox ADD COLUMN create_started INTEGER NOT NULL DEFAULT 0;
`,
  (db) => {
    db.exec(`
CREATE TABLE element_links (
  from_id TEXT NOT NULL, to_id TEXT NOT NULL, type TEXT NOT NULL,
  PRIMARY KEY (from_id, to_id, type));
CREATE INDEX element_links_to ON element_links(to_id, type);
`);
    const rows = db.prepare<[], { id: string; kind: string; text: string; data: string }>(
      "SELECT id, kind, text, data FROM elements WHERE deleted = 0").all();
    for (const r of rows) writeLinks(db, { id: r.id, kind: r.kind as never, text: r.text, data: JSON.parse(r.data) });
  },
  (db) => {
    db.exec(`
CREATE TABLE search_docs (rowid INTEGER PRIMARY KEY, element_id TEXT NOT NULL UNIQUE, norm TEXT NOT NULL);
CREATE VIRTUAL TABLE search_fts USING fts5(norm, content='search_docs', content_rowid='rowid', tokenize='trigram');
CREATE TRIGGER search_docs_ai AFTER INSERT ON search_docs BEGIN
  INSERT INTO search_fts(rowid, norm) VALUES (new.rowid, new.norm); END;
CREATE TRIGGER search_docs_ad AFTER DELETE ON search_docs BEGIN
  INSERT INTO search_fts(search_fts, rowid, norm) VALUES ('delete', old.rowid, old.norm); END;
CREATE TRIGGER search_docs_au AFTER UPDATE ON search_docs BEGIN
  INSERT INTO search_fts(search_fts, rowid, norm) VALUES ('delete', old.rowid, old.norm);
  INSERT INTO search_fts(rowid, norm) VALUES (new.rowid, new.norm); END;
`);
    const rows = db.prepare<[], { id: string; text: string }>("SELECT id, text FROM elements WHERE deleted = 0").all();
    for (const r of rows) writeSearch(db, r);
  },
  // v6: normalization became per character and drops markdown markers; re-index everything
  (db) => {
    db.exec("DELETE FROM search_docs");
    const rows = db.prepare<[], { id: string; text: string }>("SELECT id, text FROM elements WHERE deleted = 0").all();
    for (const r of rows) writeSearch(db, r);
  },
  `
CREATE TABLE files (id TEXT PRIMARY KEY, width INTEGER NOT NULL, height INTEGER NOT NULL,
  bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE notion_attached_files (element_id TEXT PRIMARY KEY, file_id TEXT NOT NULL);
`,
  // v8: every image a visitor loads asks which live elements use its file
  `
CREATE INDEX elements_by_file ON elements(json_extract(data, '$.fileId')) WHERE kind = 'image' AND deleted = 0;
`,
  // v9: a counter per space, bumped by every change, so open canvases can tell someone else changed it
  `
ALTER TABLE spaces ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
`,
  // v10: an uploaded image as the space's cover on the bookshelf
  `
ALTER TABLE spaces ADD COLUMN cover_file_id TEXT;
`,
  // v11: groups that sort spaces into sections of the bookshelf
  `
CREATE TABLE space_groups (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
ALTER TABLE spaces ADD COLUMN group_id TEXT;
`,
  // v12: flashcards of a space, scheduled with FSRS; their reviews stay local (counts for today, undo).
  // The feature was removed; the tables stay so the data that was there is not lost
  `
CREATE TABLE flashcards (
  id TEXT PRIMARY KEY, space_id TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL,
  source_element_id TEXT, schedule TEXT NOT NULL, state TEXT NOT NULL, due INTEGER NOT NULL,
  version INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX flashcards_by_space ON flashcards(space_id) WHERE deleted = 0;
CREATE INDEX flashcards_by_due ON flashcards(state, due) WHERE deleted = 0;
CREATE TABLE flashcard_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT, card_id TEXT NOT NULL, rating INTEGER NOT NULL,
  reviewed_at INTEGER NOT NULL, was_new INTEGER NOT NULL, before TEXT NOT NULL,
  version_after INTEGER NOT NULL, undone INTEGER NOT NULL DEFAULT 0);
CREATE INDEX flashcard_reviews_at ON flashcard_reviews(reviewed_at);
CREATE INDEX flashcard_reviews_by_card ON flashcard_reviews(card_id);
`,
  // v13: the reading area: a tree of folders holding articles (saved web pages and notes)
  `
CREATE TABLE folders (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE articles (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, folder_id TEXT, body TEXT NOT NULL, source_url TEXT,
  version INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX articles_by_folder ON articles(folder_id) WHERE deleted = 0;
CREATE INDEX folders_by_parent ON folders(parent_id) WHERE deleted = 0;
`,
  // v14: RSS and Atom subscriptions (synced; the fetch state is this server's own) and their inbox (this server's only)
  `
CREATE TABLE feeds (
  id TEXT PRIMARY KEY, url TEXT NOT NULL, title TEXT NOT NULL, site_url TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  etag TEXT, last_modified TEXT, fetched_at INTEGER, last_error TEXT);
CREATE INDEX feeds_by_url ON feeds(url) WHERE deleted = 0;
CREATE TABLE feed_items (
  id TEXT PRIMARY KEY, feed_id TEXT NOT NULL, guid TEXT NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL,
  summary TEXT NOT NULL, published_at INTEGER, fetched_at INTEGER NOT NULL, seen_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'new', article_id TEXT, UNIQUE (feed_id, guid));
CREATE INDEX feed_items_by_state ON feed_items(state, fetched_at);
`,
  // v15: one card in several spaces: the copies share a card id (domain/shared-card). A write to one copy's content
  // rewrites the others and moves their spaces' card_revision, which open canvases poll beside the revision
  `
ALTER TABLE elements ADD COLUMN card_id TEXT;
CREATE INDEX elements_by_card ON elements(card_id) WHERE card_id IS NOT NULL;
ALTER TABLE spaces ADD COLUMN card_revision INTEGER NOT NULL DEFAULT 0;
`,
  // v16: the 書庫: e-books (their files on disk, by id) and passages of them that quotes mention (a passage's doc_kind
  // leaves room for passages of articles); progress is JSON, a EbookLocator with how much of the book that is
  `
CREATE TABLE books (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT, format TEXT NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
  cover_file_id TEXT, progress TEXT, read_at INTEGER, version INTEGER NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX books_by_sha ON books(sha256) WHERE deleted = 0;
CREATE INDEX books_by_cover ON books(cover_file_id) WHERE cover_file_id IS NOT NULL;
CREATE TABLE passages (
  id TEXT PRIMARY KEY, doc_id TEXT NOT NULL, doc_kind TEXT NOT NULL, locator TEXT NOT NULL, quote TEXT NOT NULL,
  location_label TEXT NOT NULL, created_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX passages_by_doc ON passages(doc_id) WHERE deleted = 0;
`,
  // v17: passages become highlights (畫線), which can also be typed in by hand: no place, and a book or article, a
  // source typed as text, or nothing. Same ids, so mentions of passages still open; yellow (color NULL). The passages
  // table stays as it was, unread, so a version before this one still runs on the database after a rollback (what it
  // writes there is brought over as this one opens again: bringOverPassages).
  (db) => {
    db.exec(`
CREATE TABLE highlights (
  id TEXT PRIMARY KEY, quote TEXT NOT NULL, color TEXT, doc_kind TEXT, doc_id TEXT, locator TEXT, location_label TEXT,
  source TEXT, version INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX highlights_by_doc ON highlights(doc_id) WHERE deleted = 0 AND doc_id IS NOT NULL;
CREATE INDEX highlights_recent ON highlights(created_at) WHERE deleted = 0;
`);
    bringOverPassages(db);
  },
  // v18: an article's Traditional Chinese translation (AI, or uploaded with the CLI): the last one finished, and which
  // version of the article it was made from; apart from the article so saving one never touches the article's version
  `
CREATE TABLE article_translations (
  article_id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, source_version INTEGER NOT NULL,
  model TEXT NOT NULL, created_at INTEGER NOT NULL);
`,
  // v19: podcasts. An inbox entry's audio (its address only on this server) and length; an article saved from an
  // episode keeps the address of its audio, played from where the podcast keeps it (never downloaded to keep)
  `
ALTER TABLE feed_items ADD COLUMN audio_url TEXT;
ALTER TABLE feed_items ADD COLUMN duration_sec INTEGER;
ALTER TABLE articles ADD COLUMN audio_url TEXT;
`,
  // v20: an inbox entry's picture (its address, as the feed gives it), shown in the inbox; never synced
  `
ALTER TABLE feed_items ADD COLUMN image_url TEXT;
`,
  // v21: when an inbox entry was saved or skipped, so the lists of those show the latest first; never synced
  `
ALTER TABLE feed_items ADD COLUMN handled_at INTEGER;
`,
  // v22: where the owner last played an article's video or audio, to go on from there on any device; the last one
  // sent wins (no version), never synced, and leaves the article's version and updatedAt be
  `
CREATE TABLE article_played (article_id TEXT PRIMARY KEY, seconds REAL NOT NULL, updated_at INTEGER NOT NULL);
`,
  // v23: the inbox's subscriptions in groups (a section of the side column each); synced to Notion like the feeds
  `
CREATE TABLE feed_groups (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0);
ALTER TABLE feeds ADD COLUMN group_id TEXT;
`,
  // v24: the owner's Excalidraw library, one row for the whole site (id 'library'); synced to Notion as one file
  `
CREATE TABLE excalidraw_library (id TEXT PRIMARY KEY, items TEXT NOT NULL, version INTEGER NOT NULL, updated_at INTEGER NOT NULL);
`,
  // v25: images' and books' files to upload to R2 (docs/superpowers/specs/2026-11-04-r2-backup-design.md). Queued by
  // triggers as their rows are written, whatever writes them (an upload, a rebuild from Notion), and once for every file
  // already here; uploaded only when R2 is configured. Deleting never removes anything from R2.
  `
CREATE TABLE file_backups (
  kind TEXT NOT NULL, id TEXT NOT NULL, queued_at INTEGER NOT NULL, uploaded_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0, last_error TEXT,
  PRIMARY KEY (kind, id));
CREATE INDEX file_backups_due ON file_backups (next_attempt_at) WHERE uploaded_at IS NULL;
INSERT OR IGNORE INTO file_backups (kind, id, queued_at) SELECT 'image', id, created_at FROM files;
INSERT OR IGNORE INTO file_backups (kind, id, queued_at) SELECT 'book', id, created_at FROM books;
CREATE TRIGGER file_backups_new_image AFTER INSERT ON files BEGIN
  INSERT INTO file_backups (kind, id, queued_at) VALUES ('image', new.id, new.created_at)
  ON CONFLICT (kind, id) DO UPDATE SET queued_at = file_backups.queued_at + 1, uploaded_at = NULL, attempts = 0,
    next_attempt_at = 0, last_error = NULL;
END;
CREATE TRIGGER file_backups_changed_image AFTER UPDATE OF sha256 ON files WHEN old.sha256 IS NOT new.sha256 BEGIN
  INSERT INTO file_backups (kind, id, queued_at) VALUES ('image', new.id, new.created_at)
  ON CONFLICT (kind, id) DO UPDATE SET queued_at = file_backups.queued_at + 1, uploaded_at = NULL, attempts = 0,
    next_attempt_at = 0, last_error = NULL;
END;
CREATE TRIGGER file_backups_new_book AFTER INSERT ON books BEGIN
  INSERT INTO file_backups (kind, id, queued_at) VALUES ('book', new.id, new.created_at)
  ON CONFLICT (kind, id) DO UPDATE SET queued_at = file_backups.queued_at + 1, uploaded_at = NULL, attempts = 0,
    next_attempt_at = 0, last_error = NULL;
END;
`,
  // v26: an article visitors can read by its link (/read/<id>); every article before this is hidden, as a new one is
  `
ALTER TABLE articles ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0;
`,
  // v27: 每日新聞看板, posted by the owner's AI with the think CLI. Never synced to Notion (backed up to R2 with the rest
  // of the database); a week is kept. One item per address a day (url_key, the address without its fragment).
  `
CREATE TABLE news_items (
  id TEXT PRIMARY KEY, day TEXT NOT NULL, title TEXT NOT NULL, url TEXT, url_key TEXT, summary TEXT, source TEXT,
  topic TEXT, image_url TEXT, posted_at INTEGER NOT NULL, seq INTEGER NOT NULL);
CREATE INDEX news_items_by_day ON news_items (day, seq);
CREATE UNIQUE INDEX news_items_by_url ON news_items (day, url_key) WHERE url_key IS NOT NULL;
`,
  // v28: 白板 AI's conversation on each space, one row per message; each runs on the server and the next canvas to open
  // the space puts its plan there (docs/superpowers/specs/2026-11-07-ai-canvas-background-design.md). Never synced to
  // Notion; the newest 50 a space are kept. No foreign key: rebuilding from Notion deletes and brings back the spaces.
  `
CREATE TABLE ai_jobs (
  id TEXT PRIMARY KEY, space_id TEXT NOT NULL, created_at INTEGER NOT NULL, seq INTEGER NOT NULL,
  text TEXT NOT NULL, images INTEGER NOT NULL, selected INTEGER NOT NULL, status TEXT NOT NULL, reply TEXT NOT NULL DEFAULT '',
  result TEXT, error TEXT, model TEXT, detail TEXT, claimed_at INTEGER, placed TEXT, undone INTEGER NOT NULL DEFAULT 0);
CREATE INDEX ai_jobs_by_space ON ai_jobs (space_id, seq);
`,
  // v29: videos uploaded into articles (部落格搬家 Task 2, docs/superpowers/specs/2026-11-08-blog-design.md), kept in
  // FILES_DIR/videos as uploaded. Never synced to Notion; backed up to R2 like images and books (queued by the trigger).
  `
CREATE TABLE videos (
  id TEXT PRIMARY KEY, format TEXT NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX videos_by_sha ON videos (sha256);
CREATE TRIGGER file_backups_new_video AFTER INSERT ON videos BEGIN
  INSERT INTO file_backups (kind, id, queued_at) VALUES ('video', new.id, new.created_at)
  ON CONFLICT (kind, id) DO UPDATE SET queued_at = file_backups.queued_at + 1, uploaded_at = NULL, attempts = 0,
    next_attempt_at = 0, last_error = NULL;
END;
`,
  // v30: an article's date and summary on the blog (部落格搬家 Task 3); neither is an edit (no version bump)
  `
ALTER TABLE articles ADD COLUMN published_on TEXT;
ALTER TABLE articles ADD COLUMN summary TEXT;
`,
  // v31: books on the shelf without a file (部落格搬家 Task 4), the blog's 書架. Never synced to Notion (backed up to R2
  // with the rest of the database)
  `
CREATE TABLE listed_books (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT, category TEXT, percent INTEGER NOT NULL DEFAULT 0,
  finished_month TEXT, isbn TEXT, note TEXT, notes_article_id TEXT, is_public INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
`,
  // v32: the shelf groups books by 類型 (e-books have one too, synced to Notion) and a book without a file may have a
  // cover image (an uploaded file, like an e-book's cover)
  `
ALTER TABLE books ADD COLUMN category TEXT;
ALTER TABLE listed_books ADD COLUMN cover_file_id TEXT;
`,
  // v33: a book without a file may be given one: an e-book it is linked to (one each; a deleted book lets go of it)
  `
ALTER TABLE listed_books ADD COLUMN book_id TEXT;
CREATE UNIQUE INDEX listed_books_by_book ON listed_books (book_id) WHERE book_id IS NOT NULL;
`,
  // v34: a folder's icon may have a colour (synced to Notion); NULL: none
  `
ALTER TABLE folders ADD COLUMN color TEXT;
`,
  // v35: a folder may show one of a few line icons instead of the usual folder (synced to Notion); NULL: the usual one
  `
ALTER TABLE folders ADD COLUMN icon TEXT;
`,
  // v36: a book's reading notes may be a whiteboard instead of an article (one or the other)
  `
ALTER TABLE listed_books ADD COLUMN notes_space_id TEXT;
`,
  // v37: the Claude connector's OAuth (2026-11-13): clients that registered themselves and the connections the owner
  // allowed; tokens are kept as their SHA-256 only. A client once connected is kept (Claude reconnects with its id);
  // the refresh token a connection last replaced is kept a moment, for a retry
  `
CREATE TABLE oauth_clients (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, created_at INTEGER NOT NULL, connected_at INTEGER);
CREATE TABLE oauth_connections (
  id TEXT PRIMARY KEY, client_id TEXT NOT NULL, epoch INTEGER NOT NULL, scope TEXT NOT NULL,
  access_hash TEXT NOT NULL UNIQUE, access_expires_at INTEGER NOT NULL, refresh_hash TEXT NOT NULL UNIQUE,
  replaced_refresh_hash TEXT UNIQUE, rotated_at INTEGER, created_at INTEGER NOT NULL, used_at INTEGER NOT NULL);
CREATE INDEX oauth_connections_by_client ON oauth_connections (client_id);
`,
  // v38: the account's own API tokens (多帳號 Task 3: the CLI and the news AI of an account that has no
  // THINK_API_TOKEN), made on 帳號頁; kept as their SHA-256 only
  `
CREATE TABLE api_tokens (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, used_at INTEGER);
`,
  // v39: the activity log 統計 counted (2026-11-15; 統計 and its log were taken out 2026-11-18, the table is kept, unread
  // and unwritten): one thing done to one subject, once a Taipei day
  // (domain/activity). Kept from the day it began (meta activity.since): nothing before it is filled in
  (db) => {
    db.exec(`
CREATE TABLE activity (day TEXT NOT NULL, kind TEXT NOT NULL, subject TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (day, kind, subject));
`);
    db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('activity.since', ?)").run(taipeiDayOf(Date.now()));
  },
  // v40: a translation replaces its article (2026-11-17), so none is kept beside one any more. Those kept so far are
  // dropped, each article keeping its original (Paul's choice), and searched by it alone again. The table stays, unused
  (db) => {
    const translated = db.prepare<[], { id: string; title: string; body: string }>(`
      SELECT a.id, a.title, a.body FROM article_translations t JOIN articles a ON a.id = t.article_id WHERE a.deleted = 0`).all();
    db.exec("DELETE FROM article_translations");
    for (const a of translated) writeSearch(db, { id: a.id, text: `${a.title}\n${a.body}` });
  },
  // v41: an article may be an HTML page (2026-11-18), kept cleaned and only read; NULL: markdown. The 每日新聞看板 is
  // gone with it (its news are HTML articles the owner's script posts): news_items stays, unused
  `
ALTER TABLE articles ADD COLUMN format TEXT;
`,
  // v42: 最近觀看, the owner's home page (2026-11-18): when the owner last opened a whiteboard, an article or a book on
  // the site; a row each, the newest 200 kept. Kept from the day it began: nothing before it is filled in. Removed
  // 2026-11-27 (Paul: the home page is the inbox): the table stays as it is, read and written by nobody
  `
CREATE TABLE recent_views (kind TEXT NOT NULL, subject TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (kind, subject));
CREATE INDEX recent_views_at ON recent_views (at);
`,
  // v43: the top folders keep the order the owner sets (2026-11-18); the ones there now are numbered as the tree
  // showed them (by name), so nothing moves. NULL: below a folder
  (db) => {
    db.exec("ALTER TABLE folders ADD COLUMN position INTEGER");
    const top = db.prepare<[], { id: string; name: string }>("SELECT id, name FROM folders WHERE parent_id IS NULL AND deleted = 0").all();
    top.sort((a, b) => a.name.localeCompare(b.name, "zh-Hant") || (a.id < b.id ? -1 : 1));
    const place = db.prepare("UPDATE folders SET position = ? WHERE id = ?");
    top.forEach((f, i) => place.run(i, f.id));
  },
  // v44: 互動頁 (2026-11-21, docs/superpowers/specs/2026-11-21-interactive-pages-design.md): self-contained HTML pages
  // a skill made on the owner's computer, kept in FILES_DIR/pages as uploaded and sent back sandboxed; backed up to R2
  // like videos (queued by the trigger); a visitor's request finds the page cards using a page or a cover by index
  `
CREATE TABLE html_pages (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX html_pages_by_sha ON html_pages (sha256);
CREATE INDEX elements_by_page ON elements(json_extract(data, '$.customData.page')) WHERE kind = 'page' AND deleted = 0;
CREATE INDEX elements_by_page_cover ON elements(json_extract(data, '$.customData.cover')) WHERE kind = 'page' AND deleted = 0;
CREATE TRIGGER file_backups_new_page AFTER INSERT ON html_pages BEGIN
  INSERT INTO file_backups (kind, id, queued_at) VALUES ('page', new.id, new.created_at)
  ON CONFLICT (kind, id) DO UPDATE SET queued_at = file_backups.queued_at + 1, uploaded_at = NULL, attempts = 0,
    next_attempt_at = 0, last_error = NULL;
END;
`,
  // v45: articles in the inbox (2026-11-24, docs/superpowers/specs/2026-11-24-inbox-articles-design.md): an article
  // not yet kept in 文件 has inbox_since (when it came in or was translated; deleted 30 days after), maybe the name it
  // was sent under and its key; translated_at: when a translation last replaced its text (not filled in before)
  `
ALTER TABLE articles ADD COLUMN inbox_since INTEGER;
ALTER TABLE articles ADD COLUMN inbox_source TEXT;
ALTER TABLE articles ADD COLUMN inbox_key TEXT;
ALTER TABLE articles ADD COLUMN translated_at INTEGER;
ALTER TABLE articles ADD COLUMN inbox_skipped_at INTEGER;
CREATE INDEX articles_in_inbox ON articles(inbox_since) WHERE inbox_since IS NOT NULL AND deleted = 0;
CREATE UNIQUE INDEX articles_inbox_key ON articles(inbox_key) WHERE inbox_key IS NOT NULL AND deleted = 0;
CREATE INDEX feed_items_by_article ON feed_items(article_id) WHERE article_id IS NOT NULL;
`,
  // v46: AI 生成 (2026-11-25, docs/superpowers/specs/2026-11-25-ai-agent-design.md): an article's or whiteboard's
  // conversations (threads), their messages (a tool-calling agent's, run on the server) and what each message wrote
  // (what was there before, to undo it; the version or revision after). ai_jobs stays as it was, unread
  `
CREATE TABLE agent_threads (id TEXT PRIMARY KEY, scope TEXT NOT NULL, scope_id TEXT NOT NULL, title TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX agent_threads_by_scope ON agent_threads(scope, scope_id, updated_at);
CREATE TABLE agent_jobs (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, scope TEXT NOT NULL, scope_id TEXT NOT NULL,
  created_at INTEGER NOT NULL, seq INTEGER NOT NULL, text TEXT NOT NULL, files INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL, reply TEXT NOT NULL DEFAULT '', steps TEXT NOT NULL DEFAULT '[]', limited INTEGER NOT NULL DEFAULT 0,
  error TEXT, model TEXT, detail TEXT, undone INTEGER NOT NULL DEFAULT 0);
CREATE INDEX agent_jobs_by_thread ON agent_jobs(thread_id, seq);
CREATE TABLE agent_changes (job_id TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL, target_id TEXT NOT NULL,
  before TEXT NOT NULL, after INTEGER NOT NULL, PRIMARY KEY (job_id, seq));
`,
  // v47: the shelf's categories (類型) are a list the owner keeps (2026-11-25): added, renamed, ordered, deleted. A book
  // keeps its category's name as before; the ones books have now are put in the order the shelf showed them (the most
  // books first, by name when as many)
  (db) => {
    db.exec("CREATE TABLE book_categories (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, position INTEGER NOT NULL)");
    const used = db.prepare<[], { name: string; n: number }>(`SELECT name, COUNT(*) AS n FROM (
      SELECT TRIM(category) AS name FROM listed_books WHERE deleted = 0 AND category IS NOT NULL
      UNION ALL SELECT TRIM(category) FROM books WHERE deleted = 0 AND category IS NOT NULL
        AND id NOT IN (SELECT book_id FROM listed_books WHERE deleted = 0 AND book_id IS NOT NULL)) WHERE name <> '' AND name <> '未分類'
      GROUP BY name`).all();
    used.sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, "zh-Hant"));
    const add = db.prepare("INSERT INTO book_categories (id, name, position) VALUES (?, ?, ?)");
    used.forEach((c, i) => add.run(globalThis.crypto.randomUUID(), c.name, i));
  },
  // v48: a whiteboard may be a diagram with an editor of its own (2026-11-26, docs/superpowers/specs/2026-11-26-board-types-design.md):
  // 'mindmap', chosen when it is made and never changed; NULL: a free board (自由白板), as every space before
  "ALTER TABLE spaces ADD COLUMN kind TEXT;",
  // v49: an API token may only read (2026-11-27, when nothing is public any more: the blog's build reads the owner's
  // 部落格 folder and books with one): 1 refuses every write on /api/* and on /mcp
  "ALTER TABLE api_tokens ADD COLUMN read_only INTEGER NOT NULL DEFAULT 0;",
  // v50: 問 AI (2026-12-01, docs/superpowers/specs/2026-12-01-ask-ai-design.md): what a message was asked within (JSON
  // AskWithin; NULL: everything), so the page shows it again on reload
  "ALTER TABLE agent_jobs ADD COLUMN within TEXT;",
  // v51: AI 生成 proposes instead of writing (2026-12-02, docs/superpowers/specs/2026-12-02-ai-proposals-design.md): what
  // a message would change (content: JSON, an article's { before, after }), on which version (base), and whether the
  // owner applied or rejected it. One pending proposal an article at most; it goes with its message
  `
CREATE TABLE agent_proposals (id TEXT PRIMARY KEY, scope TEXT NOT NULL, scope_id TEXT NOT NULL, job_id TEXT NOT NULL,
  status TEXT NOT NULL, base INTEGER NOT NULL, content TEXT NOT NULL, places INTEGER NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX agent_proposals_by_job ON agent_proposals(job_id);
CREATE UNIQUE INDEX agent_proposals_pending ON agent_proposals(scope, scope_id) WHERE status = 'pending';
`,
  // v52: a proposal from outside the site (2026-12-02, the Claude connector's and the CLI's writes are proposals too):
  // its "message" is not the owner's words but who proposed (Claude, ChatGPT, CLI…); NULL: the owner's message
  "ALTER TABLE agent_jobs ADD COLUMN source TEXT;",
  // v53: what the owner attaches to an AI 生成 or 問 AI message is kept (2026-12-02, Paul: the AI reads it the whole
  // thread long): its file in FILES_DIR/attachments/<id>, backed up to R2 like an image. It goes when its message goes
  // (the thread deleted, or pushed out by newer ones): file_drops says which files to remove, from disk and from R2
  `
CREATE TABLE agent_files (id TEXT PRIMARY KEY, job_id TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL,
  name TEXT NOT NULL, media_type TEXT, bytes INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX agent_files_by_job ON agent_files(job_id, seq);
CREATE TABLE file_drops (kind TEXT NOT NULL, id TEXT NOT NULL, dropped_at INTEGER NOT NULL, on_disk INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (kind, id));
CREATE TRIGGER file_backups_new_attachment AFTER INSERT ON agent_files BEGIN
  INSERT INTO file_backups (kind, id, queued_at) VALUES ('attachment', new.id, new.created_at) ON CONFLICT (kind, id) DO NOTHING;
END;
CREATE TRIGGER agent_files_of_job AFTER DELETE ON agent_jobs BEGIN
  DELETE FROM agent_files WHERE job_id = old.id;
END;
CREATE TRIGGER agent_files_dropped AFTER DELETE ON agent_files BEGIN
  DELETE FROM file_backups WHERE kind = 'attachment' AND id = old.id;
  INSERT INTO file_drops (kind, id, dropped_at) VALUES ('attachment', old.id, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER))
  ON CONFLICT (kind, id) DO NOTHING;
END;
`,
  // v54: the trash (垃圾桶, 2026-12-03, docs/superpowers/specs/2026-12-03-trash-design.md): when an article or a space
  // was deleted (kept 30 days, then gone for good), and which of a deleted space's elements went with it (a restore
  // brings those back, not the ones deleted on its canvas before). Filled in for what was deleted before by settleTrash
  `
ALTER TABLE articles ADD COLUMN deleted_at INTEGER;
ALTER TABLE spaces ADD COLUMN deleted_at INTEGER;
ALTER TABLE elements ADD COLUMN with_space INTEGER NOT NULL DEFAULT 0;
`,
  // v55: AI 簡介 (2026-12-03, docs/superpowers/specs/2026-12-03-inbox-ai-brief-design.md): an article's summary written
  // by AI, who wrote it and when (JSON: model, at, notesOnly). NULL: written by the owner, or none
  `
ALTER TABLE articles ADD COLUMN brief TEXT;
`,
  // v56: 文章的版本歷史 (2026-12-05, docs/superpowers/specs/2026-12-05-article-history-design.md): what an article in 文件
  // was before a write, its body as the article's parts (each kept once per article); gone with the article
  `
CREATE TABLE article_versions (
  id TEXT PRIMARY KEY,
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  kept_at INTEGER NOT NULL,
  cause TEXT NOT NULL,
  title TEXT NOT NULL,
  parts TEXT NOT NULL,
  bytes INTEGER NOT NULL
);
CREATE INDEX article_versions_by_article ON article_versions(article_id, kept_at);
CREATE TABLE article_version_parts (
  id INTEGER PRIMARY KEY,
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  hash INTEGER NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX article_version_parts_by_hash ON article_version_parts(article_id, hash);
`,
  // v57: what clipping a page noticed (2026-12-08, Paul): x_unrecognized, an X post the server could not pick out of the
  // page (X changed its markup?), shown above the article until the owner dismisses it. NULL: nothing
  `
ALTER TABLE articles ADD COLUMN clip_note TEXT;
`,
  // v58: AI 逐段大意 (2026-12-09, Paul): the gists of an article's parts, written with AI 簡介 (JSON BriefSections). Not
  // an edit; kept with the article in 文件. NULL: none
  `
ALTER TABLE articles ADD COLUMN brief_sections TEXT;
`,
  // v59: 文件裡上傳 PDF (2026-12-05, docs/superpowers/specs/2026-12-05-docs-upload-design.md): a PDF article's file, kept
  // as it was uploaded (one file per sha256, backed up to R2 as files/pdfs/<id>.pdf), which article shows it, and where
  // the owner left it (page and how far down, no version)
  `
CREATE TABLE pdf_files (id TEXT PRIMARY KEY, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX pdf_files_by_sha ON pdf_files (sha256);
CREATE TRIGGER file_backups_new_pdf AFTER INSERT ON pdf_files BEGIN
  INSERT INTO file_backups (kind, id, queued_at) VALUES ('pdf', new.id, new.created_at)
  ON CONFLICT (kind, id) DO UPDATE SET queued_at = file_backups.queued_at + 1, uploaded_at = NULL, attempts = 0,
    next_attempt_at = 0, last_error = NULL;
END;
ALTER TABLE articles ADD COLUMN pdf_id TEXT;
CREATE INDEX articles_by_pdf ON articles (pdf_id) WHERE pdf_id IS NOT NULL;
CREATE TABLE article_pdf_places (article_id TEXT PRIMARY KEY, page INTEGER NOT NULL, offset REAL NOT NULL, updated_at INTEGER NOT NULL);
`,
  // v60: 每日回顧 (2026-12-11, Paul): what the owner opened on which Taipei day (an article, an e-book, a space; once a
  // day; whether the article was in the inbox then, how far into the book), and the review made of each day (its inbox
  // article; NULL: the day had nothing). An article kept from the inbox notes its version then (kept_version), so it
  // is a note written that day only once edited since. recent_views (v42) stays as it was, unread
  `
CREATE TABLE day_views (
  day TEXT NOT NULL, kind TEXT NOT NULL, subject TEXT NOT NULL, at INTEGER NOT NULL, in_inbox INTEGER NOT NULL DEFAULT 0,
  book_from REAL, PRIMARY KEY (day, kind, subject));
CREATE TABLE daily_reviews (day TEXT PRIMARY KEY, article_id TEXT, made_at INTEGER NOT NULL);
ALTER TABLE articles ADD COLUMN kept_version INTEGER;
CREATE TRIGGER articles_kept AFTER UPDATE OF inbox_since ON articles
WHEN old.inbox_since IS NOT NULL AND new.inbox_since IS NULL BEGIN
  UPDATE articles SET kept_version = new.version WHERE id = new.id;
END;
`,
  // v61: 每日回顧 lists what was read in the inbox and since left it (2026-12-15, Paul): an inbox article is deleted an
  // hour after a skip or after its thirty days, so as one goes, the days it was opened keep its title, its page's
  // address and whether it was skipped
  `
ALTER TABLE day_views ADD COLUMN gone_title TEXT;
ALTER TABLE day_views ADD COLUMN gone_url TEXT;
ALTER TABLE day_views ADD COLUMN gone_skipped INTEGER;
CREATE TRIGGER day_views_inbox_gone AFTER DELETE ON articles WHEN old.inbox_since IS NOT NULL BEGIN
  UPDATE day_views SET gone_title = old.title, gone_url = old.source_url, gone_skipped = old.inbox_skipped_at IS NOT NULL
  WHERE kind = 'article' AND subject = old.id;
END;
`,
  // v62: 沒用到的圖片與影片 (2026-12-19, Paul; docs/superpowers/specs/2026-12-19-unused-images-design.md): an image or
  // video nothing names, since when it was first found so; 30 days on it goes for good. Used again: its row goes
  `
CREATE TABLE file_unused (kind TEXT NOT NULL, id TEXT NOT NULL, since INTEGER NOT NULL, PRIMARY KEY (kind, id));
`,
  // v63: 存網址的「全部」(2026-12-19, Paul): an article sent in and kept in 文件 notes when, and the name it was sent
  // under (inbox_kept_source; NULL: 存網址), so the inbox's 全部 lists it as kept for thirty days. One fetched from a
  // subscription's entry does not: its entry says so
  `
ALTER TABLE articles ADD COLUMN inbox_kept_at INTEGER;
ALTER TABLE articles ADD COLUMN inbox_kept_source TEXT;
CREATE INDEX articles_inbox_kept ON articles (inbox_kept_at) WHERE inbox_kept_at IS NOT NULL;
`,
  // v64: 搜尋網路 (2026-12-20, Paul; docs/adr/0092-ask-web-search.md): the owner turned the web search on for
  // an AI message (1), or not (0: every message before it)
  "ALTER TABLE agent_jobs ADD COLUMN web_search INTEGER NOT NULL DEFAULT 0;",
  // v65: 和 AI 一起回顧 (2026-12-23, Paul; docs/superpowers/specs/2026-12-23-review-chat-design.md): a day gone over with
  // the AI: started, done (its note saved: note_id at note_version as the AI wrote it) or dismissed (今天不用), and
  // the questions it planned
  `
CREATE TABLE review_chats (day TEXT PRIMARY KEY, state TEXT NOT NULL, planned INTEGER, note_id TEXT, note_version INTEGER, at INTEGER NOT NULL);
`,
  // v66: 和 AI 一起回顧 goes over only what was really read (2026-12-25, Paul; docs/superpowers/specs/
  // 2026-12-25-review-only-read-design.md): how long it was in front of the owner that day, how far in they got and
  // from where, and when that came to having read it (domain/reading.ts). seconds NULL: opened before this, counted
  `
ALTER TABLE day_views ADD COLUMN seconds REAL;
ALTER TABLE day_views ADD COLUMN reach REAL;
ALTER TABLE day_views ADD COLUMN reach_from REAL;
ALTER TABLE day_views ADD COLUMN read_at INTEGER;
`,
  // v67: what an AI message used (2026-12-26, Paul; docs/adr/0110-agent-usage.md): when it ended, how many times the
  // model was asked, and the tokens of its answers (cached_tokens: the part of input_tokens the provider had cached).
  // NULL: not known (a message from before, or the server restarted while it ran)
  `
ALTER TABLE agent_jobs ADD COLUMN ended_at INTEGER;
ALTER TABLE agent_jobs ADD COLUMN asks INTEGER;
ALTER TABLE agent_jobs ADD COLUMN input_tokens INTEGER;
ALTER TABLE agent_jobs ADD COLUMN cached_tokens INTEGER;
ALTER TABLE agent_jobs ADD COLUMN output_tokens INTEGER;
`,
  // v68: the calls to the connector's tools (2026-12-26, Paul; docs/adr/0111-agent-log-and-connector-calls.md): who
  // (Claude, ChatGPT, API token…), which tool, whether it worked and how long it took; never what was asked or answered.
  // Kept ninety days
  `
CREATE TABLE connector_calls (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, app TEXT NOT NULL, tool TEXT NOT NULL, ok INTEGER NOT NULL, ms INTEGER NOT NULL);
CREATE INDEX connector_calls_by_time ON connector_calls(at);
`,
  // v69: 待辦 (2026-12-30, Paul; docs/adr/0136-todos.md): what the owner wants to do, a sentence each. state: open, done
  // or dropped (ended_at says when); result: what came of it. Never deleted
  `
CREATE TABLE todos (
  id TEXT PRIMARY KEY, text TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'open', result TEXT, ended_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
`,
  // v70: todos from a review (2026-12-30, Paul; docs/adr/0137-review-todos.md). review_chats.todos: what the AI offered
  // and what was answered, JSON {offer, settled}; todos.day, source_id: the review a todo came from and what it was about
  `
ALTER TABLE review_chats ADD COLUMN todos TEXT;
ALTER TABLE todos ADD COLUMN day TEXT;
ALTER TABLE todos ADD COLUMN source_id TEXT;
`,
  // v71: 回顧開場先問舊的待辦 (2026-12-30, Paul; docs/adr/0138-review-asks.md): when a todo was last asked about. Which ones
  // a day asks about is in review_chats.todos (JSON: asks)
  `
ALTER TABLE todos ADD COLUMN asked_at INTEGER;
`,
  // v72: 和 AI 一起做 (2026-12-30, Paul; docs/adr/0139-work-on-a-todo.md): the conversation of 問 AI a todo is worked on in
  // (it may be gone since), and the notes saved from it (JSON: article ids)
  `
ALTER TABLE todos ADD COLUMN thread_id TEXT;
ALTER TABLE todos ADD COLUMN notes TEXT;
`,
];

function currentVersion(db: Database.Database): number {
  const hasMeta = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
  if (!hasMeta) return 0;
  const v = db.prepare<[], { value: string }>("SELECT value FROM meta WHERE key = 'schema_version'").get();
  return v ? Number(v.value) : 0;
}

export function migrate(db: Database.Database): void {
  for (let v = currentVersion(db); v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      const step = MIGRATIONS[v]!;
      if (typeof step === "string") db.exec(step);
      else step(db);
      db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)").run(String(v + 1));
    })();
  }
  if (currentVersion(db) >= 17) db.transaction(() => bringOverPassages(db))();
  db.transaction(() => turnTextCardsIntoStickies(db))();
  db.transaction(() => turnShapeCardsIntoStickies(db))();
  if (currentVersion(db) >= 15) separateSharedEmbeds(db);
  if (currentVersion(db) >= 45) db.transaction(() => settleInboxArticles(db))();
  if (currentVersion(db) >= 54) db.transaction(() => settleTrash(db, Date.now()))();
  // the AI keys the server kept before 2026-11-18 go, every time (a rollback's release would keep one again)
  dropStoredAiKeys(db);
}

/**
 * An article in the inbox has no folder and is never public, and nothing finds it but the inbox. An older release
 * (rolled back to) knows nothing of the inbox: one it moved into a folder or made public is in 文件 now, and one it
 * wrote is indexed. Run every time the database opens: the first are let go of the inbox (and indexed by their next
 * write; search them now too), the rest taken out of search and mentions again.
 */
function settleInboxArticles(db: Database.Database): void {
  const moved = db.prepare<[], { id: string; title: string; body: string; format: string | null }>(`SELECT id, title, body, format
    FROM articles WHERE inbox_since IS NOT NULL AND (folder_id IS NOT NULL OR is_public = 1)`).all();
  const settle = db.prepare(`UPDATE articles SET inbox_since = NULL, inbox_source = NULL, inbox_key = NULL, inbox_skipped_at = NULL
    WHERE id = ?`);
  for (const a of moved) {
    settle.run(a.id);
    indexArticle(db, { id: a.id, title: a.title, body: a.body, ...(a.format === "html" || a.format === "pdf" ? { format: a.format } : {}) });
  }
  const held = db.prepare<[], string>(`SELECT a.id FROM articles a WHERE a.inbox_since IS NOT NULL
    AND (EXISTS (SELECT 1 FROM search_docs d WHERE d.element_id = a.id) OR EXISTS (SELECT 1 FROM element_links l WHERE l.from_id = a.id))`).pluck().all();
  for (const id of held) unindexElement(db, id);
}

/**
 * The trash (schema v54): an article or a space deleted without a time (before v54, or by an older release rolled back
 * to) gets one now, so its 30 days start today; a space's elements deleted as it was (one time for both) went with it.
 * Run every time the database opens.
 */
export function settleTrash(db: Database.Database, now: number): void {
  db.prepare("UPDATE articles SET deleted_at = ? WHERE deleted = 1 AND deleted_at IS NULL AND inbox_since IS NULL").run(now);
  const spaces = db.prepare<[], { id: string; updated_at: number }>(
    "SELECT id, updated_at FROM spaces WHERE deleted = 1 AND deleted_at IS NULL").all();
  if (spaces.length === 0) return;
  const stamp = db.prepare("UPDATE spaces SET deleted_at = ? WHERE id = ?");
  const went = db.prepare("UPDATE elements SET with_space = 1 WHERE space_id = ? AND deleted = 1 AND updated_at = ?");
  for (const s of spaces) {
    stamp.run(now, s.id);
    went.run(s.id, s.updated_at);
  }
}

/**
 * Embeds are not cards (2026-12-10, Paul): a board's embed is its own, even when another board embeds the same page.
 * An embed shared before then (card_id) becomes as many embeds as it had copies, each as it is now: nothing else
 * changes. Run every time the database opens (an older release, rolled back to, can share one again).
 */
function separateSharedEmbeds(db: Database.Database): void {
  db.prepare("UPDATE elements SET card_id = NULL WHERE kind = 'embed' AND card_id IS NOT NULL").run();
}

/**
 * Rectangle, ellipse and plain text cards are gone (2026-11-18): any left, also deleted ones (so an old undo cannot
 * bring one back), become the sticky notes plainSticky makes of them, their text as it was. Each copy of a shared
 * card is turned the same way. Run every time the database opens. Temporary: remove once production has run it
 * (docs/backlog.md).
 */
function turnShapeCardsIntoStickies(db: Database.Database): void {
  const cards = db.prepare<[], { id: string; space_id: string; data: string }>(
    "SELECT id, space_id, data FROM elements WHERE kind = 'sticky' AND json_valid(data) AND json_extract(data, '$.customData.shape') IS NOT NULL").all();
  if (cards.length === 0) return;
  const now = Date.now();
  const turn = db.prepare("UPDATE elements SET data = ?, version = version + 1, updated_at = ? WHERE id = ?");
  for (const c of cards) turn.run(JSON.stringify(plainSticky(JSON.parse(c.data))), now, c.id);
  const bump = db.prepare("UPDATE spaces SET revision = revision + 1 WHERE id = ?");
  for (const id of new Set(cards.map((c) => c.space_id))) bump.run(id);
}

/**
 * Text cards (markdown cards) are gone (2026-11-01): any left, also deleted ones (so an old undo cannot bring one
 * back), become sticky notes, their text and look kept as they were. Run every time the database opens. Temporary:
 * remove once production has run it (docs/backlog.md).
 */
function turnTextCardsIntoStickies(db: Database.Database): void {
  const cards = db.prepare<[], { id: string; space_id: string }>("SELECT id, space_id FROM elements WHERE kind = 'markdown'").all();
  if (cards.length === 0) return;
  const now = Date.now();
  const turn = db.prepare(`UPDATE elements SET kind = 'sticky', version = version + 1, updated_at = ?,
    data = CASE WHEN json_valid(data) AND json_type(data, '$.customData') = 'object'
      THEN json_set(data, '$.customData.kind', 'sticky') ELSE data END
    WHERE id = ?`);
  for (const c of cards) turn.run(now, c.id);
  const bump = db.prepare("UPDATE spaces SET revision = revision + 1 WHERE id = ?");
  for (const id of new Set(cards.map((c) => c.space_id))) bump.run(id);
}

/**
 * Passages as highlights (v17). Also run every time the database opens: a release before v17 put back after it
 * upgraded the database (a rollback) still writes passages. Only passages not yet highlights are brought over: what
 * happened to the others since (a delete there) is not.
 */
function bringOverPassages(db: Database.Database): void {
  const added = db.prepare<[], { id: string; quote: string; where: string | null; title: string | null }>(`
    SELECT p.id, p.quote, NULLIF(p.location_label, '') AS "where", b.title FROM passages p
    LEFT JOIN books b ON b.id = p.doc_id AND b.deleted = 0
    WHERE p.deleted = 0 AND NOT EXISTS (SELECT 1 FROM highlights h WHERE h.id = p.id)`).all();
  db.exec(`
INSERT INTO highlights (id, quote, color, doc_kind, doc_id, locator, location_label, source, version, created_at, updated_at, deleted)
  SELECT id, quote, NULL, doc_kind, doc_id, locator, NULLIF(location_label, ''), NULL, 1, created_at, created_at, deleted FROM passages p
  WHERE NOT EXISTS (SELECT 1 FROM highlights h WHERE h.id = p.id);
`);
  for (const r of added) writeSearch(db, { id: r.id, text: highlightIndexText({ quote: r.quote, where: r.where ?? "" }, r.title ?? undefined) });
}
