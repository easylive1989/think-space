import type Database from "better-sqlite3";
import { articleParts, partHash, utf8Bytes, type ArticleVersion, type ArticleVersionCause, type ArticleVersionItem } from "@think/shared";
import { keepsVersion } from "../../domain/article-history";
import { versionsToDrop } from "../../domain/article-version-limits";
import type { ArticleHistoryRepository } from "../../domain/repositories";

interface VersionRow { id: string; at: number; kept_at: number; cause: string; title: string; bytes: number }
const CAUSES: readonly ArticleVersionCause[] = ["edit", "ai", "restore", "other"];
const toItem = (r: VersionRow): ArticleVersionItem => ({
  id: r.id, at: r.at, keptAt: r.kept_at, cause: CAUSES.includes(r.cause as ArticleVersionCause) ? r.cause as ArticleVersionCause : "other",
  title: r.title, bytes: r.bytes,
});

/**
 * 文章的版本歷史 in SQLite (schema v56): a version is its title and the ids of its body's parts, in order; a part is
 * kept once per article, found again by its hash and then its words
 */
export function createSqliteArticleHistory(db: Database.Database): ArticleHistoryRepository & {
  /** what an article was before this write, kept by the rules (the write's own words are the article's) */
  keep(before: { id: string; title: string; body: string; updatedAt: number }, cause: ArticleVersionCause, now: number): void;
} {
  const lastKept = db.prepare<[string], number>("SELECT MAX(kept_at) FROM article_versions WHERE article_id = ?").pluck();
  const findPart = db.prepare<[string, number], { id: number; text: string }>("SELECT id, text FROM article_version_parts WHERE article_id = ? AND hash = ?");
  const addPart = db.prepare("INSERT INTO article_version_parts (article_id, hash, text) VALUES (?, ?, ?)");
  const addVersion = db.prepare(`INSERT INTO article_versions (id, article_id, at, kept_at, cause, title, parts, bytes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const listed = db.prepare<[string], VersionRow>(`SELECT id, at, kept_at, cause, title, bytes FROM article_versions
    WHERE article_id = ? ORDER BY kept_at DESC, rowid DESC`);
  // newest first by the order they were kept, not by the clock: it may go back, and the newest one must stay (ADR 0095)
  const withParts = db.prepare<[string], { id: string; parts: string }>(`SELECT id, parts FROM article_versions
    WHERE article_id = ? ORDER BY rowid DESC`);
  const one = db.prepare<[string, string], VersionRow & { parts: string }>(`SELECT id, at, kept_at, cause, title, bytes, parts
    FROM article_versions WHERE article_id = ? AND id = ?`);
  const partSizes = db.prepare<[string], { id: number; bytes: number }>(`SELECT id, length(CAST(text AS BLOB)) AS bytes
    FROM article_version_parts WHERE article_id = ?`);
  const partTexts = db.prepare<[string], { id: number; text: string }>("SELECT id, text FROM article_version_parts WHERE article_id = ?");
  const dropVersion = db.prepare("DELETE FROM article_versions WHERE id = ?");
  const dropPart = db.prepare("DELETE FROM article_version_parts WHERE id = ?");
  const total = db.prepare<[], number>(`SELECT
    COALESCE((SELECT SUM(length(CAST(text AS BLOB))) FROM article_version_parts), 0)
    + COALESCE((SELECT SUM(length(CAST(title AS BLOB)) + length(parts)) FROM article_versions), 0)`).pluck();

  const partId = (articleId: string, text: string) => {
    const hash = partHash(text);
    const found = findPart.all(articleId, hash).find((p) => p.text === text);
    return found ? found.id : Number(addPart.run(articleId, hash, text).lastInsertRowid);
  };

  /** past the limits: the oldest versions go, and then the parts no version has */
  const prune = (articleId: string) => {
    const versions = withParts.all(articleId).map((v) => ({ id: v.id, parts: JSON.parse(v.parts) as number[] }));
    const sizes = new Map(partSizes.all(articleId).map((p) => [p.id, p.bytes]));
    const drop = new Set(versionsToDrop(versions, sizes));
    if (!drop.size) return;
    for (const id of drop) dropVersion.run(id);
    const used = new Set(versions.filter((v) => !drop.has(v.id)).flatMap((v) => v.parts));
    for (const id of sizes.keys()) if (!used.has(id)) dropPart.run(id);
  };

  return {
    keep(before, cause, now) {
      const last = lastKept.get(before.id);
      if (!keepsVersion(before, { now, cause, ...(last !== null && last !== undefined ? { lastKeptAt: last } : {}) })) return;
      const parts = articleParts(before.body).map((text) => partId(before.id, text));
      addVersion.run(globalThis.crypto.randomUUID(), before.id, before.updatedAt, now, cause, before.title, JSON.stringify(parts),
        utf8Bytes(before.title) + utf8Bytes(before.body));
      prune(before.id);
    },

    list: (articleId) => listed.all(articleId).map(toItem),

    get(articleId, versionId): ArticleVersion | undefined {
      const r = one.get(articleId, versionId);
      if (!r) return undefined;
      const texts = new Map(partTexts.all(articleId).map((p) => [p.id, p.text]));
      const body = (JSON.parse(r.parts) as number[]).map((id) => texts.get(id) ?? "").join("");
      return { ...toItem(r), body };
    },

    bytes: () => total.get() ?? 0,
  };
}
