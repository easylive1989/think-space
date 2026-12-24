import type Database from "better-sqlite3";
import { extractLinks, type ElementInput, type ElementKind } from "@think/shared";

const statements = new WeakMap<Database.Database, { clear: Database.Statement; insert: Database.Statement }>();
function prepared(db: Database.Database) {
  let s = statements.get(db);
  if (!s) {
    s = {
      clear: db.prepare("DELETE FROM element_links WHERE from_id = ?"),
      insert: db.prepare("INSERT OR IGNORE INTO element_links (from_id, to_id, type) VALUES (?, ?, ?)"),
    };
    statements.set(db, s);
  }
  return s;
}

/** replaces the links that start at this element */
export function writeLinks(db: Database.Database, el: Pick<ElementInput, "id" | "text" | "data"> & { kind?: ElementKind }): void {
  const s = prepared(db);
  s.clear.run(el.id);
  for (const link of extractLinks(el)) s.insert.run(el.id, link.to, link.type);
}

/** removes the links that start at this element; links pointing at it stay and read as "deleted" */
export function clearLinks(db: Database.Database, id: string): void {
  prepared(db).clear.run(id);
}
