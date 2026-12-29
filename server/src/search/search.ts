import { NOT_CARD_BOX } from "../domain/card-box";
import type Database from "better-sqlite3";
import {
  cardFullText, cardTitle,
  htmlText, isSpaceKind, pdfText, markdownAsText, markdownLines, plainText, type ArticleHit, type EbookHit, type ElementHit, type HighlightHit, type SearchResult,
  type Snippet, type SpaceHit,
} from "@think/shared";
import type { RelationsReader } from "../infrastructure/sqlite/relations";
import type { Viewer } from "../domain/viewer";
import { normalizeWithMap, queryTerms } from "./normalize";

/** an element's stored drawing, or nothing when it does not read */
function readData(data: string): unknown {
  try { return JSON.parse(data); } catch { return undefined; }
}

export interface Searcher {
  search(q: string, viewer: Viewer, opts: { limit: number }): SearchResult;
  /** the owner's highlights matching q, best first: what search finds of them, without looking anywhere else */
  highlightIds(q: string, limit: number): string[];
}

const CANDIDATES = 500;
const BEFORE = 30;
const AFTER = 50;
const FALLBACK = 80;
/**
 * text written with Excalidraw's own tools is left out, free or inside its rectangles, diamonds and ellipses; only
 * arrow labels stay (a sticky note is the searchable kind). Checked here rather than when indexing, so it holds
 * whichever of the label and its arrow is saved first.
 */
const ONLY_ARROW_LABELS = ` AND (e.kind != 'shape' OR EXISTS (SELECT 1 FROM elements c
  WHERE c.id = json_extract(e.data, '$.containerId') AND json_extract(c.data, '$.type') = 'arrow'))`;
/** the trigram tokenizer needs at least three characters */
const isLong = (term: string) => Array.from(term).length >= 3;
/** a term as one quoted FTS string, so FTS syntax in queries is just text */
const ftsString = (term: string) => `"${term.replace(/"/g, '""')}"`;

const isLowSurrogate = (text: string, i: number) => {
  const c = text.charCodeAt(i);
  return c >= 0xdc00 && c <= 0xdfff;
};

/** a window around the first match of the first term, with every match inside it highlighted */
export function buildSnippet(display: string, terms: string[]): Snippet {
  const { norm, map } = normalizeWithMap(display);
  const ranges: { term: number; start: number; end: number }[] = [];
  terms.forEach((term, t) => {
    for (let i = norm.indexOf(term); i >= 0 && term; i = norm.indexOf(term, i + term.length)) {
      ranges.push({ term: t, start: map[i]!, end: map[i + term.length - 1]! + 1 });
    }
  });
  if (ranges.length === 0) {
    return { text: display.length > FALLBACK ? `${display.slice(0, FALLBACK)}…` : display, highlights: [] };
  }
  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  const anchor = (ranges.find((r) => r.term === 0) ?? ranges[0]!).start;
  let ws = Math.max(0, anchor - BEFORE);
  let we = Math.min(display.length, anchor + AFTER);
  if (ws > 0 && isLowSurrogate(display, ws)) ws--;
  if (we < display.length && isLowSurrogate(display, we)) we++;
  const prefix = ws > 0 ? "…" : "";
  const text = prefix + display.slice(ws, we) + (we < display.length ? "…" : "");

  const highlights: [number, number][] = [];
  for (const r of ranges) {
    const start = Math.max(r.start, ws);
    const end = Math.min(r.end, we);
    if (start >= end) continue;
    const s = start - ws + prefix.length;
    const e = end - ws + prefix.length;
    const last = highlights[highlights.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else highlights.push([s, e]);
  }
  return { text, highlights };
}

/**
 * the snippet of the text as it reads; when what was found is only where the text does not show it (a link's
 * address), of the text as it is written, so the words found are still marked
 */
function readableSnippet(display: string, source: () => string, terms: string[]): Snippet {
  const snippet = buildSnippet(display, terms);
  if (snippet.highlights.length > 0) return snippet;
  const written = buildSnippet(source(), terms);
  return written.highlights.length > 0 ? written : snippet;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * an article's title and body as text, their lines run together (the body's marks come off line by line, before
 * that), only as far as the snippet can show: a little past the first line with the first term (an article can be
 * megabytes)
 */
function articleText(title: string, body: string, first: string, format: string | null): string {
  let text = oneLine(plainText(title));
  let found = normalizeWithMap(text).norm.includes(first) ? text.length : -1;
  const lines = format === "html" ? htmlText(body).split("\n") : format === "pdf" ? pdfText(body).split("\n") : markdownLines(plainText(body));
  for (const line of lines) {
    if (found >= 0 && text.length > found + AFTER) break;
    const words = oneLine(line);
    if (!words) continue;
    text = text ? `${text} ${words}` : words;
    if (found < 0 && normalizeWithMap(words).norm.includes(first)) found = text.length;
  }
  return text;
}

export function createSearcher(db: Database.Database, relations: RelationsReader): Searcher {
  /** live highlights matching all the terms (the owner's alone: whoever asks has been checked to be the owner) */
  function findHighlights(terms: string[], limit: number): { id: string; quote: string }[] {
    const long = terms.filter(isLong);
    const short = terms.filter((t) => !isLong(t));
    const shortFilter = short.map(() => " AND instr(d.norm, ?) > 0").join("");
    return long.length > 0
      ? db.prepare<unknown[], { id: string; quote: string }>(`
          SELECT h.id, h.quote FROM search_fts f
          JOIN search_docs d ON d.rowid = f.rowid JOIN highlights h ON h.id = d.element_id
          WHERE search_fts MATCH ? AND h.deleted = 0${shortFilter}
          ORDER BY bm25(search_fts) LIMIT ?`).all(long.map(ftsString).join(" AND "), ...short, limit)
      : db.prepare<unknown[], { id: string; quote: string }>(`
          SELECT h.id, h.quote FROM search_docs d JOIN highlights h ON h.id = d.element_id
          WHERE h.deleted = 0${shortFilter}
          ORDER BY h.created_at DESC, h.id LIMIT ?`).all(...short, limit);
  }

  return {
    highlightIds(q, limit) {
      const terms = queryTerms(q);
      return terms.length === 0 ? [] : findHighlights(terms, limit).map((h) => h.id);
    },

    search(q, viewer, { limit }) {
      const terms = queryTerms(q);
      if (terms.length === 0) return { query: q, spaces: [], articles: [], books: [], highlights: [], elements: [] };
      const long = terms.filter(isLong);
      const short = terms.filter((t) => !isLong(t));
      // a highlight's card is found as its highlight (below)
      const visible = `e.deleted = 0 AND s.deleted = 0 AND e.kind != 'quote'${viewer === "visitor" ? " AND 0" : ""}${ONLY_ARROW_LABELS}`;
      const shortFilter = short.map(() => " AND instr(d.norm, ?) > 0").join("");

      // FTS ranks by bm25 when it can; one- and two-character terms are checked with instr (fast: ~7ms for 10k rows)
      const rows = long.length > 0
        ? db.prepare<unknown[], { id: string; kind: string; text: string; data: string; card: string }>(`
            SELECT d.element_id AS id, e.kind, e.text, e.data, COALESCE(e.card_id, e.id) AS card FROM search_fts f
            JOIN search_docs d ON d.rowid = f.rowid
            JOIN elements e ON e.id = d.element_id JOIN spaces s ON s.id = e.space_id
            WHERE search_fts MATCH ? AND ${visible}${shortFilter}
            ORDER BY bm25(search_fts) LIMIT ?`).all(long.map(ftsString).join(" AND "), ...short, CANDIDATES)
        : db.prepare<unknown[], { id: string; kind: string; text: string; data: string; card: string }>(`
            SELECT d.element_id AS id, e.kind, e.text, e.data, COALESCE(e.card_id, e.id) AS card FROM search_docs d
            JOIN elements e ON e.id = d.element_id JOIN spaces s ON s.id = e.space_id
            WHERE ${visible}${shortFilter}
            ORDER BY e.updated_at DESC, e.id LIMIT ?`).all(...short, CANDIDATES);

      const elements: ElementHit[] = [];
      // a card shared by several spaces is one hit, whose element lists the copies the viewer can see
      const cards = new Set<string>();
      for (const row of rows) {
        if (elements.length >= limit) break;
        if (cards.has(row.card)) continue;
        const rel = relations.relations(row.id, viewer);
        if (!rel || rel.element.status !== "ok" || !("spaceId" in rel.element) || rel.element.kind === "space") continue;
        // a sticky note's title reads before its text
        const seen = (t: string) => plainText(relations.redactForViewer(t, viewer));
        const text = seen(row.kind === "sticky" ? cardFullText({ kind: row.kind, text: row.text, data: readData(row.data) }) : row.text);
        cards.add(row.card);
        elements.push({
          element: rel.element,
          // a sticky note's text is markdown: its words, without the marks (its title is plain text)
          snippet: row.kind === "sticky"
            ? readableSnippet([cardTitle({ kind: row.kind, data: readData(row.data) }), markdownAsText(seen(row.text))].filter(Boolean).join("\n"), () => text, terms) : buildSnippet(text, terms),
          relations: { mentions: rel.mentions, mentionedBy: rel.mentionedBy, arrows: rel.arrows },
        });
      }

      const spaces: SpaceHit[] = db.prepare<[], { id: string; name: string; kind: string | null }>(`
          SELECT id, name, kind FROM spaces
          WHERE deleted = 0 AND ${NOT_CARD_BOX}${viewer === "visitor" ? " AND 0" : ""}
          ORDER BY created_at DESC, rowid DESC`).all()
        .filter((sp) => { const n = normalizeWithMap(sp.name).norm; return terms.every((t) => n.includes(t)); })
        .map((sp) => ({ id: sp.id, name: sp.name, ...(isSpaceKind(sp.kind) ? { kind: sp.kind } : {}) }));

      // the reading area is the owner's alone: for a visitor it is not even queried
      const articles: ArticleHit[] = [];
      if (viewer === "owner") {
        const found = long.length > 0
          ? db.prepare<unknown[], { id: string; title: string; body: string; format: string | null }>(`
              SELECT a.id, a.title, a.body, a.format FROM search_fts f
              JOIN search_docs d ON d.rowid = f.rowid JOIN articles a ON a.id = d.element_id
              WHERE search_fts MATCH ? AND a.deleted = 0 AND a.inbox_since IS NULL${shortFilter}
              ORDER BY bm25(search_fts) LIMIT ?`).all(long.map(ftsString).join(" AND "), ...short, limit)
          : db.prepare<unknown[], { id: string; title: string; body: string; format: string | null }>(`
              SELECT a.id, a.title, a.body, a.format FROM search_docs d JOIN articles a ON a.id = d.element_id
              WHERE a.deleted = 0 AND a.inbox_since IS NULL${shortFilter}
              ORDER BY a.updated_at DESC, a.id LIMIT ?`).all(...short, limit);
        const summaries = relations.lookup(found.map((a) => a.id), "owner");
        found.forEach((a, i) => {
          const article = summaries[i]!;
          if (article.status !== "ok" || article.kind !== "article") return;
          const words = a.format === "html" ? htmlText(a.body) : a.format === "pdf" ? pdfText(a.body) : plainText(a.body);
          const written = () => oneLine(`${plainText(a.title)}\n${words}`);
          articles.push({ article, snippet: readableSnippet(articleText(a.title, a.body, terms[0]!, a.format), written, terms) });
        });
      }

      // the 書庫 too, by title and author (not by contents); few enough to read them all, as spaces are
      const books: EbookHit[] = [];
      if (viewer === "owner") {
        const found = db.prepare<[], { id: string; title: string; author: string | null }>(`
            SELECT id, title, author FROM books WHERE deleted = 0
            ORDER BY COALESCE(read_at, created_at) DESC, rowid DESC`).all()
          .filter((b) => { const n = normalizeWithMap(`${b.title}\n${b.author ?? ""}`).norm; return terms.every((t) => n.includes(t)); })
          .slice(0, limit);
        const summaries = relations.lookup(found.map((b) => b.id), "owner");
        found.forEach((b, i) => {
          const book = summaries[i]!;
          if (book.status === "ok" && book.kind === "book") books.push({ book, ...(b.author ? { author: b.author } : {}) });
        });
      }

      // highlights, by their words, what they are from, where and source (the index holds all of that)
      const highlights: HighlightHit[] = [];
      if (viewer === "owner") {
        const found = findHighlights(terms, limit);
        const summaries = relations.lookup(found.map((h) => h.id), "owner");
        found.forEach((h, i) => {
          const highlight = summaries[i]!;
          if (highlight.status !== "ok" || highlight.kind !== "highlight") return;
          const quote = oneLine(h.quote);
          highlights.push({ highlight, snippet: readableSnippet(quote, () => `${quote} — ${highlight.label}`, terms) });
        });
      }

      return { query: q, spaces, articles, books, highlights, elements };
    },
  };
}
