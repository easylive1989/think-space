import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useLocation } from "wouter";
import { drawHighlights } from "../highlights/draw";
import { createPainter } from "../highlights/paint";
import { formatTime } from "../i18n/format";
import { t } from "../i18n";
import { BriefText } from "../reader/BriefText";
import { HtmlPage } from "../reader/HtmlArticleView";
import { SITE_IMAGE, type KeptWhole } from "./shelf";

export const savedTime = (at: number) => formatTime(at, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** in an HTML article's frame, where the site's styles do not reach */
const FRAMED = "display:flex;align-items:center;justify-content:center;min-height:72px;margin:8px 0;padding:0 12px;border:1px dashed currentColor;opacity:.6;font:13px sans-serif";

/** what the article shows from a server (videos, boards, pictures not on this device) as gray boxes that say so */
export function withoutTheServers(html: string, framed = false): string {
  const page = document.createElement("template");
  page.innerHTML = html;
  for (const el of page.content.querySelectorAll("img, video, iframe, .board-embed")) {
    if (/^(blob|data):/.test(el.getAttribute("src") ?? "")) continue;
    const box = document.createElement("span");
    box.className = "media-gone";
    if (framed) box.setAttribute("style", FRAMED);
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
  // this device's copies of its pictures, for as long as it is shown
  const [html, setHtml] = useState<string | null>(null);
  useLayoutEffect(() => {
    const urls = new Map([...article.pictures].map(([id, picture]) => [id, URL.createObjectURL(picture)]));
    const own = article.html.replace(SITE_IMAGE, (address, id: string) => urls.get(id) ?? address);
    setHtml(withoutTheServers(own, article.format === "html"));
    return () => { for (const url of urls.values()) URL.revokeObjectURL(url); };
  }, [article]);
  const painter = useMemo(() => createPainter(), []);
  useEffect(() => () => painter.clear(), [painter]);
  useLayoutEffect(() => {
    painter.clear();
    if (body.current) drawHighlights(body.current, article.highlights, painter);
  }, [article, html, painter]);

  const [saying, setSaying] = useState(false);
  useEffect(() => {
    if (!saying) return;
    const timer = setTimeout(() => setSaying(false), 4000);
    return () => clearTimeout(timer);
  }, [saying]);

  const onClick = (e: MouseEvent) => {
    const link = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[href], a.mention");
    const href = link?.getAttribute("href") ?? "";
    // (a board, a card or a book it mentions has no page without the server)
    if (link?.dataset.mention && !link.classList.contains("mention-article")) { e.preventDefault(); setSaying(true); return; }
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
      {html === null ? null : article.format === "html"
        ? <HtmlPage title={article.title} body={html} />
        : <div ref={body} className="article-body" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />}
      {saying && <div className="toast" role="status">{t("offline.notKept")}</div>}
    </article>
  );
}
