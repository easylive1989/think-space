import { MENTION_RE } from "@think/shared";
import { renderSticky, type MentionView } from "./markdown";

const SOURCE_MARK = "\n\n— ";

/**
 * A highlight's card's text as its quote and the source line under it (`sourced`: its last paragraph is "— source").
 * A source a visitor may not read is a mention without its name (the server takes names out for visitors): no line.
 */
function splitQuoteCard(text: string, sourced: boolean | undefined): { quote: string; source?: string } {
  const at = sourced ? text.lastIndexOf(SOURCE_MARK) : -1;
  if (at < 0) return { quote: text };
  const source = text.slice(at + SOURCE_MARK.length);
  const mentions = [...source.matchAll(MENTION_RE)];
  const unnamed = mentions.length === 1 && mentions[0]![0] === source.trim() && mentions[0]![2] === "";
  return { quote: text.slice(0, at), ...(unnamed ? {} : { source }) };
}

/** the card's HTML: the quote as written (a sticky note's rendering: plain text, mentions linked), then its source */
export function renderQuoteCard(text: string, sourced: boolean | undefined, view: MentionView): string {
  const { quote, source } = splitQuoteCard(text, sourced);
  const html = `<div class="quote-text">${renderSticky(quote, view)}</div>`;
  return source === undefined ? html : `${html}<div class="quote-source">— ${renderSticky(source, view)}</div>`;
}
