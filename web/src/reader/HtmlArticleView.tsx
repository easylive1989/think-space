import { useEffect, useMemo, useRef, useState } from "react";
import type { ArticleRecord } from "@think/shared";
import { useKeepOffline } from "../offline/use-keep-offline";
import { sendLinksOutOfHomeScreenApp } from "../ui/home-screen-links";

/**
 * Put after the page's own styles: the frame is as tall as the page and only the reading area scrolls. Without it a
 * page's own height (100%) or a pixel of rounding leaves the frame a scroll of its own, which takes the wheel first.
 * Sideways stays as the page has it: a table wider than the frame can still be reached.
 */
const ONE_SCROLL = "<style>html,body{height:auto!important;max-height:none!important;overscroll-behavior:auto!important}"
  + "html{min-height:0!important;overflow-y:hidden!important}</style>";

/** a length measured by the window's height (100vh, 50dvh); not one within a name (.h-100vh) */
const WINDOW_HEIGHT = /(?<![\w.-])([+-]?(?:\d+\.?\d*|\.\d+))[sld]?v(?:h|b|max)\b/gi;

/**
 * The page's style sheets and style attributes with the window's height as it is, in px. In the frame 100vh is the
 * frame's height, and the frame is as tall as the page: a page of 100vh and some padding would grow with every
 * measure and never stop, laid out again and again while it is read.
 */
const fixedToWindow = (body: string, windowHeight: number): string =>
  body.replace(/<style>[^]*?<\/style>|<[a-z][^>]* style="[^"]*"/gi, (css) =>
    css.replace(WINDOW_HEIGHT, (_, n: string) => `${Math.round(Number(n) * windowHeight) / 100}px`));

/**
 * the page as the frame shows it: what the server kept (its style sheets, then its body), with links opening in a
 * new tab. Nothing in it runs: the frame may not run scripts, and it is under the site's own CSP besides
 */
export const htmlArticleDocument = (body: string, windowHeight: number): string =>
  `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"></head><body>${fixedToWindow(body, windowHeight)}${ONE_SCROLL}</body></html>`;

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
  const doc = useMemo(() => htmlArticleDocument(body, window.innerHeight), [body]);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let stop = () => {};
    const measure = () => {
      const page = el.contentDocument?.documentElement;
      if (!page) return;
      // and the scroll bar along the bottom of a page wider than the frame, where it takes room
      const h = Math.ceil(page.scrollHeight) + Math.max(0, el.clientHeight - page.clientHeight);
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
