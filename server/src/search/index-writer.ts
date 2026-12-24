import type Database from "better-sqlite3";
import { indexText } from "./normalize";

const statements = new WeakMap<Database.Database, { upsert: Database.Statement; remove: Database.Statement }>();
function prepared(db: Database.Database) {
  let s = statements.get(db);
  if (!s) {
    s = {
      upsert: db.prepare(`INSERT INTO search_docs (element_id, norm) VALUES (?, ?)
        ON CONFLICT (element_id) DO UPDATE SET norm = excluded.norm`),
      remove: db.prepare("DELETE FROM search_docs WHERE element_id = ?"),
    };
    statements.set(db, s);
  }
  return s;
}

/** the FTS table follows search_docs through triggers */
export function writeSearch(db: Database.Database, el: { id: string; text: string }): void {
  const norm = indexText(el.text);
  if (norm.trim() === "") prepared(db).remove.run(el.id);
  else prepared(db).upsert.run(el.id, norm);
}

export function clearSearch(db: Database.Database, id: string): void {
  prepared(db).remove.run(id);
}
