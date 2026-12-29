import type Database from "better-sqlite3";
import { isSpaceKind } from "@think/shared";
import type { SpaceRepository } from "../../domain/repositories";
import type { Space } from "../../domain/space";
import { CARD_BOX_KIND, CARD_BOX_NAME, NOT_CARD_BOX } from "../../domain/card-box";

export interface SpaceRow {
  id: string; name: string; kind: string | null; cover_file_id: string | null; group_id: string | null;
  created_at: number; updated_at: number;
}
/** the columns toSpace reads */
const SPACE_COLUMNS = "id, name, kind, cover_file_id, group_id, created_at, updated_at";

const toSpace = (r: SpaceRow): Space => ({
  id: r.id, name: r.name, ...(isSpaceKind(r.kind) ? { kind: r.kind } : {}), ...(r.cover_file_id ? { coverFileId: r.cover_file_id } : {}),
  ...(r.group_id ? { groupId: r.group_id } : {}),
  createdAt: r.created_at, updatedAt: r.updated_at,
});

export function createSqliteSpaceRepository(db: Database.Database): SpaceRepository {
  const select = db.prepare<[string], SpaceRow>(`SELECT ${SPACE_COLUMNS} FROM spaces WHERE id = ? AND deleted = 0 AND ${NOT_CARD_BOX}`);
  const selectBox = db.prepare<[], SpaceRow>(`SELECT ${SPACE_COLUMNS} FROM spaces WHERE kind = '${CARD_BOX_KIND}' AND deleted = 0 ORDER BY rowid LIMIT 1`);
  const insert = db.prepare("INSERT INTO spaces (id, name, kind, is_public, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)");
  const update = db.prepare(`UPDATE spaces SET name = ?, cover_file_id = ?, group_id = ?, updated_at = ?
    WHERE id = ?`);
  const softDelete = db.prepare(`UPDATE spaces SET deleted = 1, updated_at = ?, deleted_at = ? WHERE id = ? AND deleted = 0 AND ${NOT_CARD_BOX}`);
  const bump = db.prepare("UPDATE spaces SET revision = revision + 1 WHERE id = ?");
  const ungroup = db.prepare("UPDATE spaces SET group_id = NULL WHERE group_id = ?");
  const selectRevision = db.prepare<[string], number>("SELECT revision FROM spaces WHERE id = ? AND deleted = 0").pluck();
  const bumpCards = db.prepare("UPDATE spaces SET card_revision = card_revision + 1 WHERE id = ?");
  const selectCardRevision = db.prepare<[string], number>(
    "SELECT card_revision FROM spaces WHERE id = ? AND deleted = 0").pluck();

  return {
    list() {
      return db.prepare<[], SpaceRow>(`
        SELECT ${SPACE_COLUMNS} FROM spaces
        WHERE deleted = 0 AND ${NOT_CARD_BOX}
        ORDER BY created_at DESC, rowid DESC`).all().map(toSpace);
    },

    get(id) {
      const row = select.get(id);
      return row && toSpace(row);
    },

    cardBox() {
      const row = selectBox.get();
      return row && toSpace(row);
    },

    addCardBox(id, now) {
      insert.run(id, CARD_BOX_NAME, CARD_BOX_KIND, now, now);
      return this.cardBox()!;
    },

    add(space) {
      insert.run(space.id, space.name, space.kind ?? null, space.createdAt, space.updatedAt);
    },

    save(space) {
      update.run(space.name, space.coverFileId ?? null, space.groupId ?? null, space.updatedAt, space.id);
    },

    remove(id, now) {
      if (softDelete.run(now, now, id).changes === 0) return false;
      return true;
    },

    revision: (id) => selectRevision.get(id),
    bumpRevision: (id) => { bump.run(id); },
    cardRevision: (id) => selectCardRevision.get(id),
    bumpCardRevision: (id) => { bumpCards.run(id); },

    ungroupAll(groupId) {
      ungroup.run(groupId);
    },
  };
}
