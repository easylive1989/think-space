import { useEffect, useMemo, useRef, useState } from "react";
import type { ArticleRecord } from "@think/shared";
import { useKeepOffline } from "../offline/use-keep-offline";
import { sendLinksOutOfHomeScreenApp } from "../ui/home-screen-links";

/**
 * the page as the frame shows it: what the server kept (its style sheets, then its body), with links opening in a
 * new tab. Nothing in it runs: the frame may not run scripts, and it is under the site's own CSP besides
 */
export const htmlArticleDocument = (body: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"></head><body>${body}</body></html>`;

/**
 * no allow-scripts: nothing in the page runs, whatever got through the server's cleaning. allow-same-origin only so
 * the reading area can measure the page (to show it whole, scrolled with the reader); allow-popups so its links open
 * in a new tab, an ordinary one (escaping the sandbox)
 */
export const HTML_ARTICLE_SANDBOX = "allow-same-origin allow-popups allow-popups-to-escape-sandbox";

/**
 * An HTML article (one the owner's script posted, such as the day's news): its page in a frame of its own, styled by
 * itself alone (the site's styles do not reach it, nor its the site's), as tall as the page so the reading area
 * scrolls it. Only read: no highlights, no editing.
 */
export function HtmlArticleView({ article, keepAs }: { article: ArticleRecord; /** as ArticleView's */ keepAs?: "docs" | "inbox" }) {
  useKeepOffline(keepAs, article, article.body, NONE);
  return <HtmlPage title={article.title} body={article.body} />;
}
const NONE: never[] = [];

/** the page itself, in its frame */
export function HtmlPage({ title, body }: { title: string; body: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(0);
  const doc = useMemo(() => htmlArticleDocument(body), [body]);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let stop = () => {};
    const measure = () => {
      const page = el.contentDocument?.documentElement;
      if (!page) return;
      const h = Math.ceil(page.scrollHeight);
      setHeight((was) => (Math.abs(was - h) > 1 ? h : was));
    };
    const loaded = () => {
      stop();
      const page = el.contentDocument;
      if (!page) return;
      measure();
      // pictures coming in, fonts, a narrower window: the page's height changes after it is drawn
      const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
      observer?.observe(page.documentElement);
      if (page.body) observer?.observe(page.body);
      page.addEventListener("load", measure, true);
      window.addEventListener("resize", measure);
      // a click in the frame never reaches the page's own listener (main.tsx)
      const keepLinks = sendLinksOutOfHomeScreenApp(page);
      stop = () => {
        observer?.disconnect();
        keepLinks();
        page.removeEventListener("load", measure, true);
        window.removeEventListener("resize", measure);
      };
    };
    el.addEventListener("load", loaded);
    if (el.contentDocument?.readyState === "complete" && el.contentDocument.body?.childNodes.length) loaded();
    return () => {
      el.removeEventListener("load", loaded);
      stop();
    };
  }, [doc]);

  return (
    <div className="article-html">
      <iframe ref={frame} title={title} srcDoc={doc} sandbox={HTML_ARTICLE_SANDBOX} referrerPolicy="no-referrer"
        style={height ? { height } : undefined} />
    </div>
  );
}
