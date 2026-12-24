import type Database from "better-sqlite3";
import type { ImageChoiceStore } from "../../application/image-settings";

/** 文章 AI's picture model in meta (image.model); the service checks what it reads */
export function createSqliteImageChoiceStore(db: Database.Database): ImageChoiceStore {
  const get = db.prepare<[string], string>("SELECT value FROM meta WHERE key = ?").pluck();
  const set = db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)");
  return {
    read: () => get.get("image.model") ?? null,
    write: (model) => { set.run("image.model", model); },
  };
}
