import type Database from "better-sqlite3";
import { cardSearchWords, cardTextMatches, type CardPlacement, type CardWallKind, type CardWallPage, type HighlightSummary, type WallCard, type WallCardLook } from "@think/shared";
import type { RelationsReader } from "./relations";
import { CARD_BOX_KIND } from "../../domain/card-box";

/**
 * The owner's card wall (/cards): every card of every space, a shared card's copies as one, and the highlights in no
 * space, the latest edited first. Board cards (白板卡) are not cards to read, nor embeds (2026-12-10), so the wall leaves them out. Read in SQL across elements, spaces and highlights, like search; the owner's alone
 * (GET /api/cards asks for the owner), so nothing here is redacted.
 */
export interface CardWall {
  /**
   * `q`: only the cards whose text, as it shows, has every word of it (a sticky's words, a
   * highlight's quote, where and source and its book's or article's title). Throws "invalid_cursor" for a `before` it
   * did not hand out.
   */
  list(opts: { kind: CardWallKind; space?: string; q?: string; before?: string; limit: number }): CardWallPage;
  /** one card (by its card id, or the id of any of its copies) as the wall shows it; undefined when none of it is live */
  get(id: string): WallCard | undefined;
}

const CARD_KINDS = { sticky: ["sticky"], quote: ["quote"], all: ["sticky", "quote"] } as const;
/** the parts of customData a card is drawn with on the wall */
/** a sticky note's title (customData.title), "" for none (and for anything else) */
const STICKY_TITLE = `(CASE WHEN e.kind = 'sticky' THEN TRIM(COALESCE(json_extract(e.data, '$.customData.title'), '')) ELSE '' END)`;

const LOOK_KEYS = ["kind", "shape", "fill", "fontSize", "color", "sourced", "title", "textAlign", "verticalAlign"];

interface Row { src: "card" | "highlight"; id: string; edited: number; text?: string }
interface CopyRow { id: string; card: string; space_id: string; space_name: string; space_kind: string | null; kind: string; text: string; data: string; version: number; updated_at: number }

const cursorOf = (r: Row) => `${r.edited}:${r.id}`;
function parseCursor(raw: string): { edited: number; id: string } {
  const m = raw.match(/^(\d{1,16}):(.+)$/);
  if (!m) throw new Error("invalid_cursor");
  return { edited: Number(m[1]), id: m[2]! };
}

function lookOf(data: Record<string, unknown>): WallCardLook {
  const custom = (data.customData ?? {}) as Record<string, unknown>;
  const customData = Object.fromEntries(LOOK_KEYS.filter((k) => custom[k] !== undefined).map((k) => [k, custom[k]]));
  return {
    ...(typeof data.backgroundColor === "string" ? { backgroundColor: data.backgroundColor } : {}),
    customData,
  };
}

/** the first `n` rows whose text has every word */
function matching(rows: Row[], words: string[], n: number): Row[] {
  const kept: Row[] = [];
  for (const r of rows) {
    if (kept.length === n) break;
    if (cardTextMatches(r.text ?? "", words)) kept.push(r);
  }
  return kept;
}

export function createCardWall(db: Database.Database, relations: RelationsReader): CardWall {
  /** the live copies of these cards in live spaces, by card, the latest edited first */
  const copiesOf = (cardIds: string[]) => {
    const copies = new Map<string, CopyRow[]>();
    if (cardIds.length === 0) return copies;
    const marks = cardIds.map(() => "?").join(", ");
    const found = db.prepare<string[], CopyRow>(`
      SELECT e.id, COALESCE(e.card_id, e.id) AS card, e.space_id, s.name AS space_name, s.kind AS space_kind, e.kind, e.text, e.data, e.version, e.updated_at
      FROM elements e JOIN spaces s ON s.id = e.space_id AND s.deleted = 0
      WHERE e.deleted = 0 AND (e.card_id IN (${marks}) OR (e.card_id IS NULL AND e.id IN (${marks})))
      ORDER BY e.updated_at DESC, e.rowid DESC`).all(...cardIds, ...cardIds);
    for (const c of found) copies.set(c.card, [...(copies.get(c.card) ?? []), c]);
    return copies;
  };
  const cardOfElement = db.prepare<[string], string>("SELECT card_id FROM elements WHERE id = ? AND card_id IS NOT NULL").pluck();
  const cardOf = (id: string, of: CopyRow[] | undefined, edited: number): WallCard | undefined => {
    const latest = of?.[0];
    if (!latest || !(CARD_KINDS.all as readonly string[]).includes(latest.kind)) return undefined;
    // the card box is no board: a card only in it is in none (domain/card-box)
    const placements: CardPlacement[] = of.filter((c) => c.space_kind !== CARD_BOX_KIND)
      .map((c) => ({ id: c.id, spaceId: c.space_id, spaceName: c.space_name }));
    return {
      kind: latest.kind as "sticky" | "quote", id, text: latest.text,
      look: lookOf(JSON.parse(latest.data) as Record<string, unknown>), editedAt: edited, placements,
      elementId: latest.id, version: latest.version,
    };
  };
  return {
    get(id) {
      // by the card's id, else by one of its copies' (what a mention names)
      const cardId = cardOfElement.get(id) ?? id;
      const of = copiesOf([cardId]).get(cardId);
      return cardOf(cardId, of, Math.max(0, ...(of ?? []).map((c) => c.updated_at)));
    },

    list({ kind, space, q, before, limit }) {
      const words = cardSearchWords(q ?? "");
      const searching = words.length > 0;
      const after = before === undefined ? undefined : parseCursor(before);
      const cardKinds = CARD_KINDS[kind];
      // a highlight in no space is listed under "all" with no space picked, and nowhere else
      const withHighlights = kind === "all" && space === undefined;
      const parts: string[] = [];
      const params: Record<string, unknown> = searching ? {} : { limit: limit + 1 };
      parts.push(`
        SELECT 'card' AS src, COALESCE(e.card_id, e.id) AS id, MAX(e.updated_at) AS edited${searching ? `, ${STICKY_TITLE} || char(10) || e.text AS text` : ""}
        FROM elements e JOIN spaces s ON s.id = e.space_id AND s.deleted = 0
        WHERE e.deleted = 0 AND e.kind IN (${cardKinds.map((k) => `'${k}'`).join(", ")})
          AND (e.kind != 'sticky' OR TRIM(e.text, ' ' || char(9, 10, 13)) != '' OR ${STICKY_TITLE} != '')
        GROUP BY COALESCE(e.card_id, e.id)${space !== undefined ? " HAVING SUM(e.space_id = @space) > 0" : ""}`);
      if (space !== undefined) params.space = space;
      if (withHighlights) {
        parts.push(`
          SELECT 'highlight' AS src, h.id, h.updated_at AS edited${searching ? `,
            h.quote || char(10) || COALESCE(h.location_label, '') || char(10) || COALESCE(h.source, '') || char(10) ||
            COALESCE(b.title, a.title, '') AS text` : ""}
          FROM highlights h${searching ? `
          LEFT JOIN books b ON h.doc_kind = 'book' AND b.id = h.doc_id
          LEFT JOIN articles a ON h.doc_kind = 'article' AND a.id = h.doc_id` : ""}
          WHERE h.deleted = 0 AND NOT EXISTS (
            SELECT 1 FROM elements e JOIN spaces s ON s.id = e.space_id AND s.deleted = 0
            WHERE e.card_id = h.id AND e.deleted = 0 AND e.kind = 'quote')`);
      }
      if (after) Object.assign(params, { t: after.edited, after: after.id });
      // a search reads every card's text (the owner's cards: thousands at most) and keeps the first that have the words
      const found = db.prepare<Record<string, unknown>, Row>(`
        SELECT src, id, edited${searching ? ", text" : ""} FROM (${parts.join(" UNION ALL ")})
        ${after ? "WHERE edited < @t OR (edited = @t AND id < @after)" : ""}
        ORDER BY edited DESC, id DESC${searching ? "" : " LIMIT @limit"}`).all(params);
      const rows = searching ? matching(found, words, limit + 1) : found;
      const page = rows.slice(0, limit);

      const copies = copiesOf(page.filter((r) => r.src === "card").map((r) => r.id));
      const highlightIds = page.filter((r) => r.src === "highlight").map((r) => r.id);
      const summaries = new Map<string, HighlightSummary>();
      for (const s of highlightIds.length ? relations.lookup(highlightIds, "owner") : []) {
        if (s.status === "ok" && s.kind === "highlight") summaries.set(s.id, s as HighlightSummary);
      }

      const cards: WallCard[] = [];
      for (const r of page) {
        if (r.src === "highlight") {
          const summary = summaries.get(r.id);
          if (summary) cards.push({ kind: "highlight", id: r.id, editedAt: r.edited, summary });
          continue;
        }
        const card = cardOf(r.id, copies.get(r.id), r.edited);
        if (card) cards.push(card);
      }
      return { cards, next: rows.length > limit ? cursorOf(page[page.length - 1]!) : null };
    },
  };
}
