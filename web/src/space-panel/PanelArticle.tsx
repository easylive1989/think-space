import { useEffect, useRef, useState, type CSSProperties, type MutableRefObject, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ArticleRecord } from "@think/shared";
import { api, ApiError } from "../api/client";
import { mentionResolver } from "../cards/mention-resolver";
import { summaryTarget, type SearchTarget } from "../search/SearchResults";
import { deviceStorage } from "../ui/device-storage";
import { Loading } from "../ui/Loading";
import { readArticleSize } from "../reader/article-look";
import { ArticleView } from "../reader/ArticleView";
import { ArticleEditor } from "../reader/ArticleEditor";
import { DraftOffer } from "../reader/DraftOffer";
import { dropDraft, readDraft, type ArticleDraft } from "../reader/article-draft";
import { HtmlArticleView } from "../reader/HtmlArticleView";
import { PdfArticleView } from "../reader/PdfArticleView";
import { t } from "../i18n";
import type { PanelBoardControl } from "./board-panel";
import { confirmFirst } from "../ui/confirm";

type Load = { state: "loading" } | { state: "missing" } | { state: "error" } | { state: "ready"; article: ArticleRecord };

/**
 * Another article beside the one being read (or a book). A markdown article can be edited here (2026-12-11, Paul's
 * ask): 編輯 puts the article editor in the panel, saved as on its own page (完成, Ctrl/⌘ S, or when it closes); an HTML
 * or PDF article is only read. No AI 生成, no highlights drawn or made. What it mentions opens through `onGo` (an
 * article or a board here, the rest beside it). A markdown article read here (not while edited) takes words from the
 * reader beside it: 放進文章 puts a highlight at its end (2026-12-15), through `control`.
 */
export function PanelArticle({ articleId, onGo, actions, control }: {
  articleId: string;
  onGo(target: SearchTarget): void;
  /** the panel's head: 編輯 stands there, beside the article's name (2026-12-15, Paul's ask) */
  actions?: HTMLElement | null;
  /** what the reader beside the panel puts words into */
  control?: MutableRefObject<PanelBoardControl | null>;
}) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ArticleDraft | null>(null);
  const fetchArticle = () => {
    let alive = true;
    api.getArticle(articleId).then(
      (article) => { if (alive) setLoad({ state: "ready", article }); },
      // gone, or still in the inbox (only read there): as if there were none
      (err) => { if (alive) setLoad(err instanceof ApiError && err.status === 404 ? { state: "missing" } : { state: "error" }); },
    );
    return () => { alive = false; };
  };
  useEffect(() => {
    setLoad({ state: "loading" });
    return fetchArticle();
  }, [articleId]);
  const article = load.state === "ready" ? load.article : null;
  const now = useRef({ article, editing });
  now.current = { article, editing };
  useEffect(() => {
    if (!control) return;
    const mine: PanelBoardControl = {
      // an HTML page or a PDF is only read; one being edited would refuse the words it holds when it is saved
      ready: () => !!now.current.article && !now.current.article.format && !now.current.editing,
      putInArticle: async (item) => {
        const shown = now.current.article;
        if (!shown || shown.format || now.current.editing) return false;
        const put = await api.putHighlightInArticle(shown.id, item.highlight.id);
        setLoad((l) => (l.state === "ready" && l.article.id === put.id ? { state: "ready", article: put } : l));
        return true;
      },
      mayLeave: async () => true,
    };
    control.current = mine;
    return () => { if (control.current === mine) control.current = null; };
  }, [control]);
  // a draft left on this device (here or on the article's own page) is offered while it is read
  useEffect(() => {
    setDraft(article && !editing ? readDraft(deviceStorage(), article.id) : null);
  }, [article?.id, editing]);
  if (load.state === "loading") return <Loading />;
  if (load.state === "missing") return <p className="page muted">{t("panel.articleMissing")}</p>;
  if (load.state === "error") return <p className="page error">{t("panel.articleFailed")}</p>;
  const ready = load.article;
  const scale = readArticleSize(deviceStorage()) / 100;
  const markdown = ready.format !== "html" && ready.format !== "pdf";
  const top = (done?: ReactNode) => (
    <div className={done ? "article-top panel-article-top editing" : "article-top panel-article-top"}>
      {/* where the reading page has the folders: here only room, so 編輯 (or 完成) stands at the right */}
      <span className="article-path" aria-hidden="true" />
      {done ?? <button type="button" onClick={() => setEditing(true)}>{t("reader.edit")}</button>}
    </div>
  );
  return (
    <div className="panel-article" style={{ "--article-scale": String(scale) } as CSSProperties}>
      {ready.format === "html" ? <HtmlArticleView key={ready.id} article={ready} /> : ready.format === "pdf" ? (
        <PdfArticleView key={ready.id} article={ready} />
      ) : editing ? (
        <ArticleEditor key={ready.id} article={ready} top={top}
          onSaved={(saved) => setLoad({ state: "ready", article: { ...ready, ...saved } })}
          onDone={() => setEditing(false)}
          onReload={async () => {
            if (!(await confirmFirst(t("reader.reloadConfirm"), t("ui.reload")))) return;
            dropDraft(deviceStorage(), ready.id); setEditing(false); fetchArticle();
          }} />
      ) : (
        <>
          {markdown && (actions
            ? createPortal(<button type="button" className="space-panel-edit" onClick={() => setEditing(true)}>{t("reader.edit")}</button>, actions)
            : top())}
          {draft && (
            <DraftOffer draft={draft} newerOnServer={ready.version !== draft.base} onEdit={() => setEditing(true)}
              onDrop={() => { dropDraft(deviceStorage(), ready.id); setDraft(null); }} />
          )}
          <ArticleView key={ready.id} article={ready} inbox
            onMention={(id) => { const s = mentionResolver.get(id); if (s?.status === "ok") onGo(summaryTarget(s)); }} />
        </>
      )}
    </div>
  );
}
