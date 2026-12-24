/** the words of a selection that go with a question at most (a whole chapter selected goes as its start) */
export const QUOTE_MAX = 2000;

/** the quote as it goes: the selection's start, cut where it is too long */
export const quoteOf = (selected: string): string => (selected.length > QUOTE_MAX ? `${selected.slice(0, QUOTE_MAX)}…` : selected);

/**
 * The question with the words selected on the page (2026-12-14): after the owner's words (so a thread's title is
 * still the question), a Markdown quote, every line of it marked, so it reads as one paragraph of the message.
 */
export function withQuote(said: string, quote: string | null): string {
  const words = quote?.trim();
  if (!words) return said;
  return `${said}\n\n${quoteOf(words).split("\n").map((line) => (line.trim() ? `> ${line}` : ">")).join("\n")}`;
}

/** a question as sent, back into the owner's words and the quote after them (its last paragraph, when every line is quoted) */
export function splitQuote(text: string): { said: string; quote: string | null } {
  const cut = text.lastIndexOf("\n\n");
  if (cut < 0) return { said: text, quote: null };
  const lines = text.slice(cut + 2).split("\n");
  if (!lines.every((line) => line === ">" || line.startsWith("> "))) return { said: text, quote: null };
  return { said: text.slice(0, cut), quote: lines.map((line) => line.slice(2)).join("\n") };
}
