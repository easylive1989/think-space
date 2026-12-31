import { useEffect, useLayoutEffect, useMemo, useRef, type MouseEvent } from "react";
import { useLocation } from "wouter";
import { drawHighlights } from "../highlights/draw";
import { createPainter } from "../highlights/paint";
import { formatTime } from "../i18n/format";
import { t } from "../i18n";
import { BriefText } from "../reader/BriefText";
import { HtmlPage } from "../reader/HtmlArticleView";
import type { KeptWhole } from "./shelf";

export const savedTime = (at: number) => formatTime(at, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** what the article shows from a server (its pictures, videos, boards) as gray boxes that say so */
export function withoutTheServers(html: string): string {
  const page = document.createElement("template");
  page.innerHTML = html;
  for (const el of page.content.querySelectorAll("img, video, iframe, .board-embed")) {
    const box = document.createElement("span");
    box.className = "media-gone";
    box.setAttribute("role", "img");
    const name = el.tagName === "IMG" ? t("offline.picture") : el.tagName === "VIDEO" ? t("offline.video") : el.tagName === "IFRAME" ? t("offline.page") : t("offline.board");
    box.textContent = name;
    box.setAttribute("aria-label", name);
    el.replaceWith(box);
  }
  return page.innerHTML;
}

/** an article as this device kept it: read, with its highlights, and nothing else done to it */
export function OfflineArticle({ article, onLatest }: {
  article: KeptWhole;
  /** the server can be reached again: shows the article as it is there */
  onLatest?(): void;
}) {
  const [, navigate] = useLocation();
  const body = useRef<HTMLDivElement>(null);
  const html = useMemo(() => (article.format === "html" ? "" : withoutTheServers(article.html)), [article]);
  const painter = useMemo(() => createPainter(), []);
  useEffect(() => () => painter.clear(), [painter]);
  useLayoutEffect(() => {
    painter.clear();
    if (body.current) drawHighlights(body.current, article.highlights, painter);
  }, [article, html, painter]);

  const onClick = (e: MouseEvent) => {
    const link = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[href], a.mention");
    const href = link?.getAttribute("href") ?? "";
    // what it mentions is another article, or what only the server has: the page asked for says which
    const to = link?.dataset.mention ? `/read/${encodeURIComponent(link.dataset.mention)}` : /^\/(?!\/)/.test(href) ? href : "";
    if (!to || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };

  return (
    <article className="article-read offline-article">
      {onLatest
        ? <p className="notice ok" role="status"><span>{t("offline.back")}</span><button type="button" className="sm" onClick={onLatest}>{t("offline.latest")}</button></p>
        : <p className="notice" role="status">{t("offline.readOnly", { time: savedTime(article.savedAt) })}</p>}
      {article.format !== "html" && <h1 className="article-title" tabIndex={-1}>{article.title}</h1>}
      {article.summary && (
        <section className="article-summary" aria-label={t("reader.summary")}>
          <span className="article-summary-label">{t("reader.summary")}</span>
          <BriefText text={article.summary} />
        </section>
      )}
      {article.format === "html"
        ? <HtmlPage title={article.title} body={article.html} />
        : <div ref={body} className="article-body" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />}
    </article>
  );
}
