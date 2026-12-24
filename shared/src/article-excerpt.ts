import { articleWords } from "./pdf-text";

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const EXCERPT_CHARS = 120;

/**
 * How an article's card describes it: its summary (摘要) when it has one, else the start of its words (markdown marks
 * and an HTML article's tags gone; a PDF's words), on one line, at most 120 characters (… when cut); undefined when it has no words.
 */
export function articleExcerpt(a: { summary?: string | null; body: string; format?: string | null }): string | undefined {
  const summary = oneLine(a.summary ?? "");
  const words = summary || oneLine(articleWords(a));
  if (!words) return undefined;
  const chars = Array.from(words);
  return chars.length > EXCERPT_CHARS ? `${chars.slice(0, EXCERPT_CHARS).join("")}…` : words;
}
