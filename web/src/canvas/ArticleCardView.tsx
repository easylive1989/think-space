import { memo } from "react";
import { mentionResolver, useMentionSummaries, type MentionResolver } from "../cards/mention-resolver";
import { t } from "../i18n";

const ArticleIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
    <path d="M6 3h9l4 4v14H6z" /><path d="M9 12h7M9 16h7" />
  </svg>
);

/**
 * A 文章卡 (article card): an article of the reading area, by its title, folder and excerpt (its summary, else the start
 * of its words), looked up as it is drawn (with mentions, in one lookup), so a rename or an edit shows without
 * rewriting the card. Its title opens the article; anywhere else it drags like any card. A deleted article reads
 * 已刪除的文章 to the owner; one a visitor cannot see reads exactly like one that never was.
 */
function ArticleCardViewInner({ articleId, onOpen, resolver = mentionResolver }: {
  articleId: string; onOpen: (articleId: string) => void; resolver?: MentionResolver;
}) {
  const summary = useMentionSummaries([articleId], resolver).get(articleId);
  if (summary?.status === "ok" && summary.kind === "article") {
    return (
      <div className="article-card">
        <div className="article-card-head"><ArticleIcon /><span className="article-card-place">{summary.folderPath || t("canvas.article")}</span></div>
        <button type="button" className="article-card-open" title={t("canvas.openArticle", { label: summary.label })} aria-label={t("canvas.openArticle", { label: summary.label })}
          onClick={(e) => { e.stopPropagation(); onOpen(articleId); }}>{summary.label}</button>
        {summary.excerpt && <p className="article-card-excerpt">{summary.excerpt}</p>}
      </div>
    );
  }
  const gone = summary?.status === "deleted" ? t("canvas.articleDeleted") : summary ? t("canvas.articleMissing") : "…";
  return (
    <div className="article-card article-missing">
      <div className="article-card-head"><ArticleIcon /><span className="article-card-place">{t("canvas.article")}</span></div>
      <span className="article-card-name">{gone}</span>
    </div>
  );
}

export const ArticleCardView = memo(ArticleCardViewInner);
