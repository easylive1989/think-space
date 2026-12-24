import type Database from "better-sqlite3";
import type { FolderRepository } from "../../domain/repositories";
import { isFolderColor, isFolderIcon } from "@think/shared";
import type { Folder } from "../../domain/folder";

export interface FolderRow { id: string; name: string; parent_id: string | null; color: string | null; icon: string | null; position: number | null; created_at: number; updated_at: number }
export const FOLDER_COLUMNS = "id, name, parent_id, color, icon, position, created_at, updated_at";

export const toFolder = (r: FolderRow): Folder => ({
  id: r.id, name: r.name, ...(r.parent_id ? { parentId: r.parent_id } : {}), ...(isFolderColor(r.color) ? { color: r.color } : {}), ...(isFolderIcon(r.icon) ? { icon: r.icon } : {}),
  ...(r.parent_id === null && r.position !== null ? { position: r.position } : {}),
  createdAt: r.created_at, updatedAt: r.updated_at,
});

export function createSqliteFolderRepository(db: Database.Database): FolderRepository {
  const select = db.prepare<[string], FolderRow>(`SELECT ${FOLDER_COLUMNS} FROM folders WHERE id = ? AND deleted = 0`);
  const insert = db.prepare("INSERT INTO folders (id, name, parent_id, color, icon, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const update = db.prepare("UPDATE folders SET name = ?, parent_id = ?, color = ?, icon = ?, position = ?, updated_at = ? WHERE id = ?");
  const softDelete = db.prepare("UPDATE folders SET deleted = 1, updated_at = ? WHERE id = ? AND deleted = 0");
  const contents = db.prepare<[string, string], number>(`
    SELECT EXISTS (SELECT 1 FROM folders WHERE parent_id = ? AND deleted = 0)
        OR EXISTS (SELECT 1 FROM articles WHERE folder_id = ? AND deleted = 0)`).pluck();

  return {
    list: () => db.prepare<[], FolderRow>(`SELECT ${FOLDER_COLUMNS} FROM folders WHERE deleted = 0 ORDER BY name, id`).all().map(toFolder),

    get(id) {
      const row = select.get(id);
      return row && toFolder(row);
    },

    add(folder) {
      insert.run(folder.id, folder.name, folder.parentId ?? null, folder.color ?? null, folder.icon ?? null, folder.position ?? null, folder.createdAt, folder.updatedAt);
    },

    save(folder) {
      update.run(folder.name, folder.parentId ?? null, folder.color ?? null, folder.icon ?? null, folder.position ?? null, folder.updatedAt, folder.id);
    },

    remove(id, now) {
      if (softDelete.run(now, id).changes === 0) return false;
      return true;
    },

    hasContents: (id) => contents.get(id, id) === 1,
  };
}
