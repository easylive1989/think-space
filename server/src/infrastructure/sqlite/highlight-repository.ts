import type Database from "better-sqlite3";
import { highlightColor, type HighlightDoc, type HighlightLocator } from "@think/shared";
import type { HighlightDocReader, HighlightRepository } from "../../domain/repositories";
import { highlightIndexText, type Highlight } from "../../domain/highlight";
import { clearSearch, writeSearch } from "../../search/index-writer";

export interface HighlightRow {
  id: string; quote: string; color: string | null; doc_kind: "book" | "article" | null; doc_id: string | null;
  locator: string | null; location_label: string | null; source: string | null; version: number;
  created_at: number; updated_at: number;
}
export const HIGHLIGHT_COLUMNS = "id, quote, color, doc_kind, doc_id, locator, location_label, source, version, created_at, updated_at";

/** a place kept as JSON; anything unreadable reads as none: the highlight is then shown as typed in */
function parseLocator(json: string | null): HighlightLocator | undefined {
  if (!json) return undefined;
  try {
    const l = JSON.parse(json) as HighlightLocator;
    return l && typeof l === "object" && typeof l.kind === "string" ? l : undefined;
  } catch {
    return undefined;
  }
}

export function toHighlight(r: HighlightRow): Highlight {
  const doc = r.doc_kind && r.doc_id ? { kind: r.doc_kind, id: r.doc_id } : undefined;
  const locator = doc ? parseLocator(r.locator) : undefined;
  return {
    id: r.id, quote: r.quote, color: highlightColor(r.color), ...(doc ? { doc } : {}), ...(locator ? { locator } : {}),
    where: r.location_label ?? "", ...(r.source ? { source: r.source } : {}),
    version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

/** a highlight's columns, in HIGHLIGHT_COLUMNS order */
const highlightValues = (h: Highlight) => [
  h.id, h.quote, h.color === "yellow" ? null : h.color, h.doc?.kind ?? null, h.doc?.id ?? null,
  h.locator ? JSON.stringify(h.locator) : null, h.where || null, h.source ?? null, h.version, h.createdAt, h.updatedAt,
];

/** a book's or article's title while it is there */
function liveTitle(db: Database.Database, doc: HighlightDoc | undefined): string | undefined {
  if (!doc) return undefined;
  const table = doc.kind === "book" ? "books" : "articles";
  return db.prepare<[string], string>(`SELECT title FROM ${table} WHERE id = ? AND deleted = 0`).pluck().get(doc.id);
}

/** what search finds a highlight by (domain/highlight highlightIndexText) */
function indexHighlight(db: Database.Database, h: Highlight): void {
  writeSearch(db, { id: h.id, text: highlightIndexText(h, liveTitle(db, h.doc)) });
}

/** a book or article was renamed or deleted: its highlights are found under its name as it is now */
export function reindexHighlightsOf(db: Database.Database, docId: string): void {
  const rows = db.prepare<[string], HighlightRow>(
    `SELECT ${HIGHLIGHT_COLUMNS} FROM highlights WHERE doc_id = ? AND deleted = 0`).all(docId);
  for (const r of rows) indexHighlight(db, toHighlight(r));
}

export function createSqliteHighlightRepository(db: Database.Database): HighlightRepository {
  const select = db.prepare<[string], HighlightRow>(`SELECT ${HIGHLIGHT_COLUMNS} FROM highlights WHERE id = ? AND deleted = 0`);
  const selectMany = db.prepare<[string], HighlightRow>(
    `SELECT ${HIGHLIGHT_COLUMNS} FROM highlights WHERE id IN (SELECT value FROM json_each(?)) AND deleted = 0`);
  const forDoc = db.prepare<[string], HighlightRow>(
    `SELECT ${HIGHLIGHT_COLUMNS} FROM highlights WHERE doc_id = ? AND deleted = 0 ORDER BY created_at, rowid`);
  const newest = db.prepare<[number], HighlightRow>(
    `SELECT ${HIGHLIGHT_COLUMNS} FROM highlights WHERE deleted = 0 ORDER BY created_at DESC, rowid DESC LIMIT ?`);
  const insert = db.prepare(`INSERT INTO highlights (${HIGHLIGHT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const update = db.prepare(`UPDATE highlights SET quote = ?, color = ?, doc_kind = ?, doc_id = ?, locator = ?,
    location_label = ?, source = ?, version = ?, updated_at = ? WHERE id = ?`);
  const softDelete = db.prepare("UPDATE highlights SET deleted = 1, updated_at = ? WHERE id = ? AND deleted = 0");
  return {
    get(id) {
      const r = select.get(id);
      return r && toHighlight(r);
    },
    getMany(ids) {
      const list = [...new Set(ids)];
      if (list.length === 0) return new Map();
      return new Map(selectMany.all(JSON.stringify(list)).map((r) => [r.id, toHighlight(r)]));
    },
    listForDoc: (docId) => forDoc.all(docId).map(toHighlight),
    recent: (limit) => newest.all(limit).map(toHighlight),
    add(h) {
      insert.run(...highlightValues(h));
      indexHighlight(db, h);
    },
    save(h) {
      const [id, ...rest] = highlightValues(h);
      // created_at never changes
      update.run(...rest.slice(0, 8), rest[9], id);
      indexHighlight(db, h);
    },
    remove(id, now) {
      if (softDelete.run(now, id).changes === 0) return false;
      clearSearch(db, id);
      return true;
    },
  };
}

export function createSqliteHighlightDocReader(db: Database.Database): HighlightDocReader {
  const book = db.prepare<[string], { title: string; deleted: number; format: "pdf" | "epub" }>(
    "SELECT title, deleted, format FROM books WHERE id = ?");
  const article = db.prepare<[string], { title: string; deleted: number; format: string | null }>(
    "SELECT title, deleted, format FROM articles WHERE id = ? AND inbox_since IS NULL");
  return {
    find(doc) {
      if (doc.kind === "book") {
        const r = book.get(doc.id);
        return r && { title: r.title, deleted: r.deleted === 1, format: r.format };
      }
      const r = article.get(doc.id);
      return r && { title: r.title, deleted: r.deleted === 1, ...(r.format === "pdf" ? { format: "pdf" as const } : {}) };
    },
  };
}
