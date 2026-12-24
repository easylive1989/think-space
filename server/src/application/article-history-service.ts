import type { ArticleSaveResult, ArticleVersion, ArticleVersionItem } from "@think/shared";
import type { ArticleHistoryRepository, ArticleRepository } from "../domain/repositories";
import type { ReadingService } from "./reading-service";

/**
 * 文章的版本歷史 (docs/superpowers/specs/2026-12-05-article-history-design.md): an article of 文件's past versions, and
 * one of them written back. Only a markdown article in 文件 has them (the inbox's and HTML ones: none, as if missing).
 */
export interface ArticleHistoryService {
  /** newest first; undefined: no such article in 文件 (or an HTML one) */
  list(articleId: string): ArticleVersionItem[] | undefined;
  get(articleId: string, versionId: string): ArticleVersion | undefined;
  /**
   * the article's words become the version's: an edit like any (its words now are kept first, as `restore`). base: the
   * article's version it was read at. undefined: no such article or version
   */
  restore(articleId: string, versionId: string, base: number): ArticleSaveResult | undefined;
  /** about how many bytes every article's history takes (同步與備份) */
  bytes(): number;
}

export function createArticleHistoryService(deps: {
  articles: Pick<ArticleRepository, "get">; history: ArticleHistoryRepository; reading: Pick<ReadingService, "updateArticle">;
}): ArticleHistoryService {
  const markdown = (id: string) => {
    const a = deps.articles.get(id);
    return a && a.format !== "html" ? a : undefined;
  };
  return {
    list: (articleId) => (markdown(articleId) ? deps.history.list(articleId) : undefined),
    get: (articleId, versionId) => (markdown(articleId) ? deps.history.get(articleId, versionId) : undefined),
    restore(articleId, versionId, base) {
      if (!markdown(articleId)) return undefined;
      const v = deps.history.get(articleId, versionId);
      if (!v) return undefined;
      return deps.reading.updateArticle(articleId, { base, title: v.title, body: v.body, cause: "restore" });
    },
    bytes: () => deps.history.bytes(),
  };
}
