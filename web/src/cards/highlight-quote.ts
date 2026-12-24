import { DELETED_SOURCE, type ElementSummary, type HighlightSummary } from "@think/shared";
import { escapeHtml } from "./mention-html";

/**
 * A paragraph that is one mention and nothing else, as renderMarkdown writes it (`mentionLink`, sanitized): the link's
 * id. Anything else in the paragraph (words, another mention, a picture) keeps it a link.
 */
const ALONE = /<p>\s*<a class="mention[^"]*" data-mention="([A-Za-z0-9_-]{1,64})"[^>]*>[^<]*<\/a>\s*<\/p>/g;

/** a highlight drawn as a quote: its whole text, line breaks kept, marked in its color, its source under it */
function quoteHtml(s: HighlightSummary & { text: string }): string {
  const text = escapeHtml(s.text.trim()).replace(/\r?\n/g, "<br>");
  const inner = `<span class="hq-text"><span>${text}</span></span><span class="hq-source">${escapeHtml(s.label)}</span>`;
  // its book or article gone: the quote stays, its source reads 已刪除, nothing to open
  if (!s.doc && s.label === DELETED_SOURCE) return `<div class="highlight-quote hq-deleted hl-${s.color}">${inner}</div>`;
  return `<a class="mention highlight-quote hl-${s.color}" data-mention="${s.id}">${inner}</a>`;
}

/**
 * An article's HTML with each highlight mentioned alone in its paragraph drawn as a quote (文章裡的畫線引用, ADR
 * 0012); one in a sentence stays a link, and so does one whose whole quote is not known yet. The stored markdown is
 * the same `[[<id>|…]]`.
 */
export function highlightQuotes(html: string, summaries: ReadonlyMap<string, ElementSummary>): string {
  return html.replace(ALONE, (paragraph, id: string) => {
    const s = summaries.get(id);
    return s?.status === "ok" && s.kind === "highlight" && s.text ? quoteHtml({ ...s, text: s.text }) : paragraph;
  });
}
