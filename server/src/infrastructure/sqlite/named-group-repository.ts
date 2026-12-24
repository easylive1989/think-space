import type Database from "better-sqlite3";

/** a named group as stored: the whiteboards' groups (space_groups) and the subscriptions' (feed_groups) alike */
export interface NamedGroup { id: string; name: string; createdAt: number; updatedAt: number }
interface GroupRow { id: string; name: string; created_at: number; updated_at: number }
const COLUMNS = "id, name, created_at, updated_at";

const toGroup = (r: GroupRow): NamedGroup => ({
  id: r.id, name: r.name, createdAt: r.created_at, updatedAt: r.updated_at,
});

/** a table of named groups, soft deleted, listed in the order they were made */
export function createNamedGroupRepository(db: Database.Database, table: "space_groups" | "feed_groups") {
  const all = db.prepare<[], GroupRow>(`SELECT ${COLUMNS} FROM ${table} WHERE deleted = 0 ORDER BY created_at ASC, rowid ASC`);
  const select = db.prepare<[string], GroupRow>(`SELECT ${COLUMNS} FROM ${table} WHERE id = ? AND deleted = 0`);
  const live = db.prepare<[string], number>(`SELECT 1 FROM ${table} WHERE id = ? AND deleted = 0`).pluck();
  const insert = db.prepare(`INSERT INTO ${table} (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)`);
  const update = db.prepare(`UPDATE ${table} SET name = ?, updated_at = ? WHERE id = ?`);
  const softDelete = db.prepare(`UPDATE ${table} SET deleted = 1, updated_at = ? WHERE id = ? AND deleted = 0`);

  return {
    list: (): NamedGroup[] => all.all().map(toGroup),

    get(id: string): NamedGroup | undefined {
      const row = select.get(id);
      return row && toGroup(row);
    },

    exists: (id: string) => live.get(id) !== undefined,

    add(group: NamedGroup) {
      insert.run(group.id, group.name, group.createdAt, group.updatedAt);
    },

    save(group: NamedGroup) {
      update.run(group.name, group.updatedAt, group.id);
    },

    /** false when missing or already deleted */
    remove: (id: string, now: number) => softDelete.run(now, id).changes > 0,
  };
}
