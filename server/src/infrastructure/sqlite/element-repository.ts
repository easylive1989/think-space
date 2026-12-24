import type Database from "better-sqlite3";
import type { ElementInput, ElementKind } from "@think/shared";
import type { CanvasElement, StoredVersion } from "../../domain/canvas";
import type { ElementRepository } from "../../domain/repositories";
import type { CardCopy } from "../../domain/shared-card";
import { indexElement, unindexElement } from "./element-index";

interface ElementRow {
  id: string; space_id: string; kind: ElementKind; text: string; data: string; version: number; updated_at: number;
  card_id: string | null;
}
/** the columns toElement reads */
const ELEMENT_COLUMNS = "id, space_id, kind, text, data, version, updated_at, card_id";

const toElement = (r: ElementRow): CanvasElement => ({
  id: r.id, spaceId: r.space_id, kind: r.kind, text: r.text, data: JSON.parse(r.data),
  version: r.version, updatedAt: r.updated_at, ...(r.card_id ? { cardId: r.card_id } : {}),
});

export function createSqliteElementRepository(db: Database.Database): ElementRepository {
  const listLive = db.prepare<[string], ElementRow>(`
    SELECT ${ELEMENT_COLUMNS} FROM elements
    WHERE space_id = ? AND deleted = 0`);
  // deleted ones too; an index is base62 ASCII, so the text's binary order is its order
  const top = db.prepare<[string], string | null>(`
    SELECT MAX(json_extract(data, '$.index')) FROM elements
    WHERE space_id = ? AND json_type(data, '$.index') = 'text'`).pluck();
  const selectStored = db.prepare<[string], { space_id: string; version: number; deleted: number; card_id: string | null; kind: ElementKind; text: string }>(
    "SELECT space_id, version, deleted, card_id, kind, text FROM elements WHERE id = ?");
  const selectOne = db.prepare<[string], ElementRow & { deleted: number }>(
    `SELECT ${ELEMENT_COLUMNS}, deleted FROM elements WHERE id = ?`);
  // in the order the copies were made: the first is where the card started
  const selectCopies = db.prepare<[string], ElementRow & { deleted: number }>(
    `SELECT ${ELEMENT_COLUMNS}, deleted FROM elements WHERE card_id = ? ORDER BY rowid`);
  const selectLiveCopies = db.prepare<[string], { id: string; space_id: string; card_id: string }>(`
    SELECT id, space_id, card_id FROM elements
    WHERE card_id IN (SELECT value FROM json_each(?)) AND deleted = 0 ORDER BY rowid`);
  const cardGone = db.prepare("UPDATE elements SET with_space = 0 WHERE card_id = ? AND deleted = 1 AND with_space = 1");
  const upsert = db.prepare(`
    INSERT INTO elements (id, space_id, kind, text, data, version, updated_at, deleted)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0)
    ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, text = excluded.text, data = excluded.data,
      version = excluded.version, updated_at = excluded.updated_at, deleted = 0, with_space = 0`);
  const insertCopy = db.prepare(`
    INSERT INTO elements (id, space_id, kind, text, data, version, updated_at, deleted, card_id)
    VALUES (?, ?, ?, ?, ?, 1, ?, 0, ?)`);
  const rewrite = db.prepare(`
    UPDATE elements SET kind = ?, text = ?, data = ?, version = ?, updated_at = ? WHERE id = ?`);
  const setCard = db.prepare<[string | null, string]>("UPDATE elements SET card_id = ? WHERE id = ?");
  const liveIds = db.prepare<[string], string>(
    "SELECT id FROM elements WHERE space_id = ? AND deleted = 0 ORDER BY rowid").pluck();
  const softDelete = db.prepare(`
    UPDATE elements SET deleted = 1, version = version + 1, updated_at = ?
    WHERE id = ? AND space_id = ? AND deleted = 0`);
  // the trash: what a deleted space took with it comes back with it
  const wentWithSpace = db.prepare("UPDATE elements SET with_space = 1 WHERE id = ?");
  // deleted elements count: taking a card away changes the canvas
  const lastChanges = db.prepare<[], { space_id: string; at: number }>(
    "SELECT space_id, MAX(updated_at) AS at FROM elements GROUP BY space_id");
  const roots = db.prepare<[string], string>(`
    SELECT id FROM elements WHERE space_id = ? AND deleted = 0 AND kind = 'node' AND json_extract(data, '$.parent') IS NULL
    ORDER BY rowid`).pluck();
  const charts = db.prepare<[string], string>(
    "SELECT id FROM elements WHERE space_id = ? AND deleted = 0 AND kind = 'chart' ORDER BY rowid").pluck();

  const remove = (spaceId: string, id: string, now: number) => {
    softDelete.run(now, id, spaceId);
    unindexElement(db, id);
  };
  const write = (input: ElementInput) => JSON.stringify(input.data);

  return {
    listInSpace: (spaceId) => listLive.all(spaceId).map(toElement),
    topIndex: (spaceId) => top.get(spaceId) ?? null,
    mindRoots: (spaceId) => roots.all(spaceId),
    diagramCharts: (spaceId) => charts.all(spaceId),

    find(id) {
      const row = selectOne.get(id);
      return row && { ...toElement(row), deleted: row.deleted === 1 };
    },

    storedVersions(ids) {
      const found = new Map<string, StoredVersion>();
      for (const id of ids) {
        if (found.has(id)) continue;
        const row = selectStored.get(id);
        if (row) {
          found.set(id, {
            spaceId: row.space_id, version: row.version, deleted: row.deleted === 1, kind: row.kind, text: row.text,
            ...(row.card_id ? { cardId: row.card_id } : {}),
          });
        }
      }
      return found;
    },

    copiesOf(cardIds) {
      const copies: CardCopy[] = [];
      for (const cardId of new Set(cardIds)) {
        for (const row of selectCopies.all(cardId)) copies.push({ ...toElement(row), cardId, deleted: row.deleted === 1 });
      }
      return copies;
    },

    liveCopiesOf(cardIds) {
      const ids = [...new Set(cardIds)];
      if (ids.length === 0) return [];
      return selectLiveCopies.all(JSON.stringify(ids)).map((r) => ({ id: r.id, spaceId: r.space_id, cardId: r.card_id }));
    },

    keepCardGone(cardId) {
      cardGone.run(cardId);
    },

    apply(spaceId, plan, now) {
      for (const { input, version } of plan.upserts) {
        upsert.run(input.id, spaceId, input.kind, input.text, write(input), version, now);
        indexElement(db, input);
      }
      for (const { id } of plan.deletes) remove(spaceId, id, now);
    },

    applyCopyUpdates(updates, now) {
      for (const u of updates) {
        rewrite.run(u.input.kind, u.input.text, write(u.input), u.version, now, u.id);
        // a deleted copy is not searchable and links nowhere
        if (u.deleted) continue;
        indexElement(db, u.input);
      }
    },

    addCopy(spaceId, input, cardId, now) {
      insertCopy.run(input.id, spaceId, input.kind, input.text, write(input), now, cardId);
      indexElement(db, input);
    },

    setCard(ids, cardId) {
      for (const id of ids) setCard.run(cardId, id);
    },

    removeEach(elements, now) {
      for (const e of elements) remove(e.spaceId, e.id, now);
    },

    removeAllInSpace(spaceId, now) {
      for (const id of liveIds.all(spaceId)) {
        remove(spaceId, id, now);
        wentWithSpace.run(id);
      }
    },

    lastChangeBySpace() {
      return new Map(lastChanges.all().map((r) => [r.space_id, r.at]));
    },
  };
}
