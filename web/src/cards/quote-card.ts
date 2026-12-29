import { renderSticky, type MentionView } from "./markdown";

const SOURCE_MARK = "\n\n— ";

/** a highlight's card's text as its quote and the source line under it (`sourced`: its last paragraph is "— source") */
function splitQuoteCard(text: string, sourced: boolean | undefined): { quote: string; source?: string } {
  const at = sourced ? text.lastIndexOf(SOURCE_MARK) : -1;
  return at < 0 ? { quote: text } : { quote: text.slice(0, at), source: text.slice(at + SOURCE_MARK.length) };
}

/** the card's HTML: the quote as written (a sticky note's rendering: plain text, mentions linked), then its source */
export function renderQuoteCard(text: string, sourced: boolean | undefined, view: MentionView): string {
  const { quote, source } = splitQuoteCard(text, sourced);
  const html = `<div class="quote-text">${renderSticky(quote, view)}</div>`;
  return source === undefined ? html : `${html}<div class="quote-source">— ${renderSticky(source, view)}</div>`;
}
