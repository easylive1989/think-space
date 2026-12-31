import { useEffect, useRef } from "react";
import { INBOX_DAYS, type ArticleRecord, type HighlightItem } from "@think/shared";
import { drawnHighlights } from "../highlights/draw";
import { keepArticle, offlineOn, onHold, type ArticleToKeep } from "./shelf";

/** the article is drawn first, and what comes with it (mentions' names, formulas) is waited for */
const SETTLE_MS = 500;

/**
 * Keeps the article being read on this device as it is drawn (offline/shelf.ts), and again as it changes. `as`: none,
 * it is only shown beside something else; `items`: null while its highlights are not known.
 */
export function useKeepOffline(as: "docs" | "inbox" | undefined, article: ArticleRecord, html: string, items: readonly HighlightItem[] | null) {
  const waiting = useRef<ArticleToKeep | null>(null);
  const last = useRef<ArticleToKeep | null>(null);
  const keep = () => {
    const now = waiting.current;
    waiting.current = null;
    if (now) void keepArticle(now);
  };
  // when this page first had it as it is: what is kept says so, also when only its highlights change later
  const had = useRef({ version: 0, at: 0 });
  if (had.current.version !== article.version) had.current = { version: article.version, at: Date.now() };
  const { id, version, title, sourceUrl, summary, inboxSince } = article;
  const own = article.format === "html";
  useEffect(() => {
    if (!as || !offlineOn()) return;
    const now: ArticleToKeep = {
      id, place: as, title, html, version, savedAt: had.current.at, ...(items && { highlights: drawnHighlights(items, id) }),
      ...(own && { format: "html" as const }), ...(sourceUrl && { sourceUrl }), ...(summary && { summary }),
      ...(as === "inbox" && inboxSince !== undefined && { until: inboxSince + INBOX_DAYS * 86_400_000 }),
    };
    last.current = now;
    if (!items) return;
    waiting.current = now;
    const timer = setTimeout(keep, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [as, id, version, title, sourceUrl, summary, inboxSince, own, html, items]);
  // 留在這台裝置: put there now, also when it was taken off or cleared since it was opened
  useEffect(() => onHold(async (asked) => { if (last.current?.id === asked) await keepArticle(last.current, true); }), []);
  // left before that: kept as it goes
  useEffect(() => keep, []);
}
