import type Database from "better-sqlite3";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { ProcessedImage } from "./process";
import { writeWhole } from "../infrastructure/files/disk";
import { isFileId } from "./file-id";

export { isFileId };

export type Variant = "display" | "thumb";
export interface FileMeta { id: string; width: number; height: number; bytes: number; sha256: string }

export interface FileStore {
  /** id is given when restoring a file from the backup */
  save(img: ProcessedImage, id?: string): Promise<FileMeta>;
  meta(id: string): FileMeta | undefined;
  /** undefined when the file is not on disk */
  read(id: string, variant: Variant): Promise<Buffer | undefined>;
}

const defaultId = () => randomBytes(16).toString("base64url");

export function createFileStore(db: Database.Database, opts: { dir: string; now: () => number; newId?: () => string }): FileStore {
  const newId = opts.newId ?? defaultId;
  const path = (id: string, variant: Variant) => {
    if (!isFileId(id)) throw new Error(`invalid file id ${JSON.stringify(id)}`);
    return join(opts.dir, `${id}.${variant}.webp`);
  };

  const selectMeta = db.prepare<[string], FileMeta>("SELECT id, width, height, bytes, sha256 FROM files WHERE id = ?");

  return {
    async save(img, id = newId()) {
      if (!isFileId(id)) throw new Error(`invalid file id ${JSON.stringify(id)}`);
      await Promise.all([writeWhole(path(id, "display"), img.display), writeWhole(path(id, "thumb"), img.thumb)]);
      const meta: FileMeta = { id, width: img.width, height: img.height, bytes: img.display.length, sha256: img.sha256 };
      db.prepare(`INSERT INTO files (id, width, height, bytes, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET width = excluded.width, height = excluded.height, bytes = excluded.bytes, sha256 = excluded.sha256`)
        .run(id, meta.width, meta.height, meta.bytes, meta.sha256, opts.now());
      return meta;
    },

    meta: (id) => (isFileId(id) ? selectMeta.get(id) : undefined),

    async read(id, variant) {
      if (!isFileId(id)) return undefined;
      try {
        return await readFile(path(id, variant));
      } catch {
        return undefined;
      }
    },
  };
}
