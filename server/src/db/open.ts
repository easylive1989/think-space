import Database from "better-sqlite3";
import { migrate } from "./schema";

export function openDb(path: string): Database.Database {
  const db = new Database(path);
  // "saved" means committed to SQLite (spec 5.1), so commits must survive power loss
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = FULL");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}
