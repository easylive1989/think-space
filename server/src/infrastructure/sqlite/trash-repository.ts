import type Database from "better-sqlite3";
import type { ElementInput, ElementKind } from "@think/shared";
import type { DroppedFile, TrashEntry, TrashRepository } from "../../domain/repositories";
import { folderPath } from "../../domain/folder";
import { fileIdsIn } from "../../domain/trash";
import { indexArticle } from "./article-repository";
import { indexElement, unindexElement } from "./element-index";
import { reindexHighlightsOf } from "./highlight-repository";
import { droppedId } from "./backup-store";

interface ArticleRow { id: string; title: string; folder_id: string | null; deleted_at: number }
interface SpaceRow { id: string; name: string; kind: string | null; group_id: string | null; deleted_at: number }
interface FolderRow { id: string; name: string; parent_id: string | null; deleted: number }
interface StoredFile { kind: "image" | "video" | "page" | "pdf"; id: string; format?: string; bytes: number }

/** an article in the trash: one of 文件 deleted (an inbox article is never in it: it goes for good when it goes) */
const TRASHED_ARTICLE = "deleted = 1 AND deleted_at IS NOT NULL AND inbox_since IS NULL";
const TRASHED_SPACE = "deleted = 1 AND deleted_at IS NOT NULL";
const IDS = "(SELECT value FROM json_each(@ids))";

/**
 * The trash (垃圾桶, docs/superpowers/specs/2026-12-03-trash-design.md): deleted articles and spaces, read, restored
 * and removed for good. Removing one also removes the images, videos and 互動頁 only it used: what is still named
 * anywhere else (another article, any element of another space, a cover, an AI thread, the library) stays.
 */
export function createSqliteTrashRepository(db: Database.Database): TrashRepository {
  const articles = db.prepare<[], ArticleRow>(`SELECT id, title, folder_id, deleted_at FROM articles WHERE ${TRASHED_ARTICLE}`);
  const spaces = db.prepare<[], SpaceRow>(`SELECT id, name, kind, group_id, deleted_at FROM spaces WHERE ${TRASHED_SPACE}`);
  const folders = db.prepare<[], FolderRow>("SELECT id, name, parent_id, deleted FROM folders");
  const groups = db.prepare<[], { id: string; name: string; deleted: number }>("SELECT id, name, deleted FROM space_groups");
  const article = db.prepare<[string], ArticleRow & { body: string; format: string | null; source_url: string | null }>(
    `SELECT id, title, folder_id, deleted_at, body, format, source_url FROM articles WHERE id = ? AND ${TRASHED_ARTICLE}`);
  const space = db.prepare<[string], SpaceRow>(`SELECT id, name, kind, group_id, deleted_at FROM spaces WHERE id = ? AND ${TRASHED_SPACE}`);
  const folderRow = db.prepare<[string], FolderRow>("SELECT id, name, parent_id, deleted FROM folders WHERE id = ?");
  const bringFolder = db.prepare("UPDATE folders SET deleted = 0, updated_at = ? WHERE id = ? AND deleted = 1");
  const liveGroup = db.prepare<[string], number>("SELECT 1 FROM space_groups WHERE id = ? AND deleted = 0").pluck();
  const sourceTaken = db.prepare<[string, string], number>("SELECT 1 FROM articles WHERE source_url = ? AND deleted = 0 AND id <> ?").pluck();
  const bringArticle = db.prepare(`UPDATE articles SET deleted = 0, deleted_at = NULL, folder_id = ?, source_url = ?, updated_at = ?
    WHERE id = ?`);
  const bringSpace = db.prepare("UPDATE spaces SET deleted = 0, deleted_at = NULL, group_id = ?, revision = revision + 1 WHERE id = ?");
  // a highlight's card whose highlight is gone stays gone: it would show a highlight no more
  const wentWith = db.prepare<[string], { id: string; kind: string; text: string; data: string }>(`SELECT e.id, e.kind, e.text, e.data
    FROM elements e WHERE e.space_id = ? AND e.deleted = 1 AND e.with_space = 1
      AND NOT (e.kind = 'quote' AND NOT EXISTS (SELECT 1 FROM highlights h WHERE h.id = e.card_id AND h.deleted = 0))`);
  const bringElement = db.prepare("UPDATE elements SET deleted = 0, with_space = 0, version = version + 1, updated_at = ? WHERE id = ?");

  // what the ones going say, where a file of theirs may be named
  // with their old versions and translations, which go with them
  const articleWords = db.prepare<[{ ids: string }], string>(`SELECT title || char(10) || body FROM articles WHERE id IN ${IDS}
    UNION ALL SELECT title FROM article_versions WHERE article_id IN ${IDS}
    UNION ALL SELECT text FROM article_version_parts WHERE article_id IN ${IDS}
    UNION ALL SELECT title || char(10) || body FROM article_translations WHERE article_id IN ${IDS}`).pluck();
  // a PDF article's file is named by its column, not in its words
  const pdfsOf = db.prepare<[{ ids: string }], string>(`SELECT pdf_id FROM articles WHERE id IN ${IDS} AND pdf_id IS NOT NULL`).pluck();
  const spaceWords = db.prepare<[{ ids: string }], string>(`SELECT COALESCE(cover_file_id, '') FROM spaces WHERE id IN ${IDS}
    UNION ALL SELECT text || char(10) || data FROM elements WHERE space_id IN ${IDS}`).pluck();
  const threadWords = db.prepare<[{ ids: string }], string>(`SELECT text || char(10) || reply || char(10) || steps FROM agent_jobs
    WHERE scope IN ('article', 'space') AND scope_id IN ${IDS}
    UNION ALL SELECT c.before FROM agent_changes c JOIN agent_jobs j ON j.id = c.job_id WHERE j.scope IN ('article', 'space') AND j.scope_id IN ${IDS}
    UNION ALL SELECT content FROM agent_proposals WHERE scope IN ('article', 'space') AND scope_id IN ${IDS}`).pluck();
  const image = db.prepare<[string], number>("SELECT bytes FROM files WHERE id = ?").pluck();
  const video = db.prepare<[string], { format: string; bytes: number }>("SELECT format, bytes FROM videos WHERE id = ?");
  const page = db.prepare<[string], number>("SELECT bytes FROM html_pages WHERE id = ?").pluck();
  const pdf = db.prepare<[string], number>("SELECT bytes FROM pdf_files WHERE id = ?").pluck();
  // named anywhere but in the ones going (@ids: their ids as JSON, @id: the file's id)
  const usedElsewhere = db.prepare<[{ ids: string; id: string }], number>(`SELECT
    EXISTS (SELECT 1 FROM articles WHERE id NOT IN ${IDS} AND (instr(body, @id) OR instr(title, @id) OR pdf_id = @id))
    OR EXISTS (SELECT 1 FROM article_version_parts WHERE article_id NOT IN ${IDS} AND instr(text, @id))
    OR EXISTS (SELECT 1 FROM article_versions WHERE article_id NOT IN ${IDS} AND instr(title, @id))
    OR EXISTS (SELECT 1 FROM article_translations WHERE article_id NOT IN ${IDS} AND (instr(body, @id) OR instr(title, @id)))
    OR EXISTS (SELECT 1 FROM elements WHERE space_id NOT IN ${IDS} AND (instr(data, @id) OR instr(text, @id)))
    OR EXISTS (SELECT 1 FROM spaces WHERE id NOT IN ${IDS} AND cover_file_id = @id)
    OR EXISTS (SELECT 1 FROM books WHERE cover_file_id = @id)
    OR EXISTS (SELECT 1 FROM listed_books WHERE cover_file_id = @id)
    OR EXISTS (SELECT 1 FROM excalidraw_library WHERE instr(items, @id))
    OR EXISTS (SELECT 1 FROM agent_jobs WHERE NOT (scope IN ('article', 'space') AND scope_id IN ${IDS})
      AND (instr(text, @id) OR instr(reply, @id) OR instr(steps, @id)))
    OR EXISTS (SELECT 1 FROM agent_changes c JOIN agent_jobs j ON j.id = c.job_id
      WHERE NOT (j.scope IN ('article', 'space') AND j.scope_id IN ${IDS}) AND instr(c.before, @id))
    OR EXISTS (SELECT 1 FROM agent_proposals WHERE NOT (scope IN ('article', 'space') AND scope_id IN ${IDS})
      AND instr(content, @id))`).pluck();
  const articleBytes = db.prepare<[{ ids: string }], number>(`SELECT COALESCE(SUM(length(CAST(title AS BLOB)) + length(CAST(body AS BLOB))), 0)
    FROM articles WHERE id IN ${IDS}`).pluck();
  const spaceBytes = db.prepare<[{ ids: string }], number>(`SELECT COALESCE(SUM(length(CAST(text AS BLOB)) + length(CAST(data AS BLOB))), 0)
    FROM elements WHERE space_id IN ${IDS}`).pluck();

  const dropChanges = db.prepare(`DELETE FROM agent_changes WHERE job_id IN
    (SELECT id FROM agent_jobs WHERE scope IN ('article', 'space') AND scope_id IN ${IDS})`);
  const dropProposals = db.prepare(`DELETE FROM agent_proposals WHERE scope IN ('article', 'space') AND scope_id IN ${IDS}`);
  // their attachments go with them (a trigger), from disk and R2 after
  const dropJobs = db.prepare(`DELETE FROM agent_jobs WHERE scope IN ('article', 'space') AND scope_id IN ${IDS}`);
  const dropThreads = db.prepare(`DELETE FROM agent_threads WHERE scope IN ('article', 'space') AND scope_id IN ${IDS}`);
  const dropPlayed = db.prepare("DELETE FROM article_played WHERE article_id = ?");
  const letGoOfEntry = db.prepare("UPDATE feed_items SET article_id = NULL WHERE article_id = ?");
  const dropArticle = db.prepare("DELETE FROM articles WHERE id = ?");
  const elementIds = db.prepare<[string], string>("SELECT id FROM elements WHERE space_id = ?").pluck();
  const dropElements = db.prepare("DELETE FROM elements WHERE space_id = ?");
  const dropSpace = db.prepare("DELETE FROM spaces WHERE id = ?");
  const dropImage = db.prepare("DELETE FROM files WHERE id = ?");
  const dropVideo = db.prepare("DELETE FROM videos WHERE id = ?");
  const dropPage = db.prepare("DELETE FROM html_pages WHERE id = ?");
  const dropPdf = db.prepare("DELETE FROM pdf_files WHERE id = ?");
  const dropPdfPlace = db.prepare("DELETE FROM article_pdf_places WHERE article_id = ?");
  const unqueue = db.prepare("DELETE FROM file_backups WHERE kind = ? AND id = ?");
  const unmark = db.prepare("DELETE FROM file_unused WHERE kind = ? AND id = ?");
  const dropped = db.prepare("INSERT INTO file_drops (kind, id, dropped_at) VALUES (?, ?, ?) ON CONFLICT (kind, id) DO NOTHING");
  const due = db.prepare<[number, number], string>(`SELECT id FROM articles WHERE ${TRASHED_ARTICLE} AND deleted_at < ?
    UNION ALL SELECT id FROM spaces WHERE ${TRASHED_SPACE} AND deleted_at < ?`).pluck();

  const trashedIds = () => [...articles.all().map((a) => a.id), ...spaces.all().map((s) => s.id)];

  /** the images, videos and 互動頁 only these use */
  function onlyTheirs(ids: string[]): StoredFile[] {
    if (ids.length === 0) return [];
    const json = JSON.stringify(ids);
    const named = new Set<string>();
    for (const words of [...articleWords.all({ ids: json }), ...spaceWords.all({ ids: json }), ...threadWords.all({ ids: json })]) {
      for (const id of fileIdsIn(words)) named.add(id);
    }
    for (const id of pdfsOf.all({ ids: json })) named.add(id);
    const files: StoredFile[] = [];
    for (const id of named) {
      const stored: StoredFile | undefined = (() => {
        const i = image.get(id);
        if (i !== undefined) return { kind: "image", id, bytes: i };
        const v = video.get(id);
        if (v) return { kind: "video", id, format: v.format, bytes: v.bytes };
        const p = page.get(id);
        if (p !== undefined) return { kind: "page", id, bytes: p };
        const d = pdf.get(id);
        return d !== undefined ? { kind: "pdf", id, bytes: d } : undefined;
      })();
      if (stored && !usedElsewhere.get({ ids: json, id })) files.push(stored);
    }
    return files;
  }

  /** brings the folder back, with the folders above it, when deleted; false when there is no such folder */
  function bringFoldersOf(id: string, now: number): boolean {
    const seen = new Set<string>();
    let row = folderRow.get(id);
    if (!row) return false;
    while (row && !seen.has(row.id)) {
      seen.add(row.id);
      if (row.deleted === 1) bringFolder.run(now, row.id);
      row = row.parent_id ? folderRow.get(row.parent_id) : undefined;
    }
    return true;
  }

  const fileDrop = (f: StoredFile): DroppedFile =>
    f.kind === "video" ? { kind: "video", id: f.id, format: f.format! } : f.kind === "image" ? { kind: "image", id: f.id } : { kind: f.kind, id: f.id };

  return {
    list() {
      const allFolders = folders.all();
      // a deleted folder comes back with its article, so its place is still where it goes
      const known = new Map(allFolders
        .map((f) => [f.id, { id: f.id, name: f.name, ...(f.parent_id ? { parentId: f.parent_id } : {}), createdAt: 0, updatedAt: 0 }]));
      const groupOf = new Map(groups.all().map((g) => [g.id, g]));
      const entries: TrashEntry[] = [
        ...articles.all().map((a): TrashEntry => {
          const gone = !!a.folder_id && !known.has(a.folder_id);
          const place = a.folder_id && !gone ? folderPath(a.folder_id, known) : "";
          return { kind: "article", id: a.id, title: a.title, boardKind: null, ...(place ? { place } : {}), placeGone: gone, deletedAt: a.deleted_at };
        }),
        ...spaces.all().map((s): TrashEntry => {
          const group = s.group_id ? groupOf.get(s.group_id) : undefined;
          const gone = !!s.group_id && (!group || group.deleted === 1);
          return {
            kind: "space", id: s.id, title: s.name, boardKind: s.kind, ...(group && !gone ? { place: group.name } : {}), placeGone: gone,
            deletedAt: s.deleted_at,
          };
        }),
      ];
      return entries.sort((a, b) => b.deletedAt - a.deletedAt || a.id.localeCompare(b.id));
    },

    find(id) {
      const a = article.get(id);
      if (a) return { kind: "article", deletedAt: a.deleted_at };
      const s = space.get(id);
      return s && { kind: "space", deletedAt: s.deleted_at };
    },

    restore(id, now) {
      const a = article.get(id);
      if (a) {
        const folderId = a.folder_id && bringFoldersOf(a.folder_id, now) ? a.folder_id : null;
        // a web address is saved once: another article saved it meanwhile
        const sourceUrl = a.source_url && !sourceTaken.get(a.source_url, id) ? a.source_url : null;
        bringArticle.run(folderId, sourceUrl, now, id);
        indexArticle(db, { id, title: a.title, body: a.body, ...(a.format === "html" || a.format === "pdf" ? { format: a.format } : {}) });
        reindexHighlightsOf(db, id);
        return { kind: "article", id };
      }
      const s = space.get(id);
      if (!s) return undefined;
      bringSpace.run(s.group_id && liveGroup.get(s.group_id) ? s.group_id : null, id);
      for (const e of wentWith.all(id)) {
        bringElement.run(now, e.id);
        indexElement(db, { id: e.id, kind: e.kind as ElementKind, text: e.text, data: JSON.parse(e.data) as ElementInput["data"] });
      }
      return { kind: "space", id };
    },

    purge(ids, now) {
      const going = ids.filter((id, i) => ids.indexOf(id) === i && (article.get(id) || space.get(id)));
      if (going.length === 0) return 0;
      const files = onlyTheirs(going);
      const json = JSON.stringify(going);
      dropChanges.run({ ids: json });
      dropProposals.run({ ids: json });
      dropJobs.run({ ids: json });
      dropThreads.run({ ids: json });
      for (const id of going) {
        if (article.get(id)) {
          unindexElement(db, id);
          dropPlayed.run(id);
          dropPdfPlace.run(id);
          letGoOfEntry.run(id);
          dropArticle.run(id);
        } else {
          for (const e of elementIds.all(id)) unindexElement(db, e);
          dropElements.run(id);
          unindexElement(db, id);
          dropSpace.run(id);
        }
      }
      for (const f of files) {
        ({ image: dropImage, video: dropVideo, page: dropPage, pdf: dropPdf })[f.kind].run(f.id);
        unqueue.run(f.kind, f.id);
        unmark.run(f.kind, f.id);
        const drop = fileDrop(f);
        dropped.run(drop.kind, droppedId(drop), now);
      }
      return going.length;
    },

    deletedBefore: (before) => due.all(before, before),

    bytes(ids) {
      const all = ids ?? trashedIds();
      if (all.length === 0) return 0;
      const json = JSON.stringify(all);
      const words = articleBytes.get({ ids: json })! + spaceBytes.get({ ids: json })!;
      return words + onlyTheirs(all).reduce((sum, f) => sum + f.bytes, 0);
    },
  };
}
