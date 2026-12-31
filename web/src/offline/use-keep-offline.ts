import { useEffect, useRef } from "react";
import { INBOX_DAYS, type ArticleRecord, type HighlightItem } from "@think/shared";
import { drawnHighlights } from "../highlights/draw";
import { keepArticle, offlineOn, type ArticleToKeep } from "./shelf";

/** the article is drawn first, and what comes with it (mentions' names, formulas) is waited for */
const SETTLE_MS = 500;

/**
 * Keeps the article being read on this device as it is drawn (offline/shelf.ts), and again as it changes. `as`: none,
 * it is only shown beside something else; `items`: null while its highlights are not known.
 */
export function useKeepOffline(as: "docs" | "inbox" | undefined, article: ArticleRecord, html: string, items: readonly HighlightItem[] | null) {
  const waiting = useRef<ArticleToKeep | null>(null);
  const keep = () => {
    const now = waiting.current;
    waiting.current = null;
    if (now) void keepArticle(now);
  };
  const { id, title, sourceUrl, summary, inboxSince } = article;
  const own = article.format === "html";
  useEffect(() => {
    if (!as || !items || !offlineOn()) return;
    waiting.current = {
      id, place: as, title, html, highlights: drawnHighlights(items, id),
      ...(own && { format: "html" as const }), ...(sourceUrl && { sourceUrl }), ...(summary && { summary }),
      ...(as === "inbox" && inboxSince !== undefined && { until: inboxSince + INBOX_DAYS * 86_400_000 }),
    };
    const timer = setTimeout(keep, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [as, id, title, sourceUrl, summary, inboxSince, own, html, items]);
  // left before that: kept as it goes
  useEffect(() => keep, []);
}
