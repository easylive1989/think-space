/** what a reader sees of an HTML article: words, its lines a line each */

const STYLE = /<style\b[^>]*>[\s\S]*?<\/style>/gi;
/** tags that start a new line of text */
const BLOCK = /<\/?(?:p|div|br|h[1-6]|li|ul|ol|dl|dt|dd|tr|table|thead|tbody|tfoot|section|article|header|footer|aside|nav|main|figure|figcaption|blockquote|pre|hr|details|summary|caption|address|hgroup)\b[^>]*>/gi;
const TAG = /<[^>]*>/g;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
  if (name[0] === "#") {
    const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  }
  return NAMED[name.toLowerCase()] ?? whole;
});

/**
 * An HTML article's text, for search and its snippets: no style sheets, no tags, entities read; a block's text on a
 * line of its own, blank lines dropped. Only for HTML as an article keeps it (cleaned: no "<" in its text or
 * attributes, no "</style" in a style sheet), which is why plain patterns read it right.
 */
export function htmlText(html: string): string {
  const text = html.replace(STYLE, "\n").replace(BLOCK, "\n").replace(TAG, "");
  return decode(text).split("\n").map((l) => l.replace(/[ \t\r\f\v]+/g, " ").trim()).filter(Boolean).join("\n");
}
