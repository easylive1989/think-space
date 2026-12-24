import type Database from "better-sqlite3";
import { emptyLibrary, type Library } from "../../domain/library";
import type { LibraryRepository } from "../../domain/repositories";

/** the one row's id */
const LIBRARY_ID = "library";

interface LibraryRow { items: string; version: number; updated_at: number }

const toLibrary = (r: LibraryRow): Library => ({ items: JSON.parse(r.items), version: r.version, updatedAt: r.updated_at });

/** the stored library, or undefined when none was ever saved */
const readLibraryRow = (db: Database.Database): Library | undefined => {
  const row = db.prepare<[string], LibraryRow>("SELECT items, version, updated_at FROM excalidraw_library WHERE id = ?").get(LIBRARY_ID);
  return row && toLibrary(row);
};

const writeLibraryRow = (db: Database.Database, library: Library) => {
  db.prepare(`
    INSERT INTO excalidraw_library (id, items, version, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET items = excluded.items, version = excluded.version, updated_at = excluded.updated_at`)
    .run(LIBRARY_ID, JSON.stringify(library.items), library.version, library.updatedAt);
};

export function createSqliteLibraryRepository(db: Database.Database): LibraryRepository {
  return {
    get: () => readLibraryRow(db) ?? emptyLibrary(),
    save(library) {
      writeLibraryRow(db, library);
    },
  };
}
