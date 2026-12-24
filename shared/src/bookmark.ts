/**
 * A bookmark in an article (2026-11-22, Paul: "像 Notion 的 bookmark"): a card for a web page, its picture, title,
 * description and address. Written in the article's markdown as a quote whose first line is a marker and the address,
 * so it reads well wherever the article goes (GitHub shows the lines as they are, Obsidian as a callout):
 *
 *   > [!BOOKMARK] https://example.com/page
 *   > ![](/api/files/<id>/display)
 *   > **The page's title**
 *   > Its description, one line
 *
 * The picture, title and description may each be missing, in that order. A quote that is not exactly this is an
 * ordinary quote. The title and description are escaped so that nothing in them is read as markdown, a mention or
 * a colour.
 */
export interface Bookmark {
  /** the page's address: http(s), as bookmarkAddress gives it */
  url: string;
  /** "" when the page names none */
  title: string;
  /** "" when the page has none */
  description: string;
  /** the picture, an uploaded file of the site's own (never another site's, which a visitor's browser would fetch) */
  image?: string;
}

export const BOOKMARK_TITLE_MAX = 200;
export const BOOKMARK_DESCRIPTION_MAX = 300;
const ADDRESS_MAX = 2048;

/** a bookmark's first line: the marker and its address */
export const BOOKMARK_LINE = /^[ \t]*\[!BOOKMARK\][ \t]+(\S+)[ \t]*$/i;
const IMAGE_LINE = /^!\[\]\(\/api\/files\/([A-Za-z0-9_-]{1,64})\/display\)$/;
const TITLE_LINE = /^\*\*(.+)\*\*$/;

// anything markdown, a mention or a colour could take: escaped in an address (a page's address means the same)
const ESCAPED_IN_ADDRESS = /[()[\]{}"'`|^\\]/g;
const percent = (c: string) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`;

/**
 * the address a bookmark keeps: http(s), no login in it, what markdown or a mention could take percent-escaped
 * (Wikipedia's `Foo_(bar)` too); else undefined
 */
export function bookmarkAddress(typed: string): string | undefined {
  const raw = typed.trim();
  if (!raw || /\s/.test(raw)) return undefined;
  let u: URL;
  try { u = new URL(raw); } catch { return undefined; }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password || !u.hostname) return undefined;
  if (u.hostname.startsWith("[")) return undefined;
  const href = u.href.replace(ESCAPED_IN_ADDRESS, percent);
  if (href.length > ADDRESS_MAX || /[\s<>]/.test(href)) return undefined;
  return href;
}

/** one line of words, at most `max` characters */
const oneLine = (s: string, max: number) => [...s.replace(/\s+/g, " ").trim()].slice(0, max).join("").trim();

// escaped wherever they are; a line's start is escaped too when it would begin a list, a heading or a rule
const ESCAPED = /[\\`*_[\]<>{}()!|~&#]/g;
const escapeText = (s: string) => s.replace(ESCAPED, "\\$&").replace(/^([-+=])/, "\\$1").replace(/^(\d{1,9})([.)])/, "$1\\$2");
const unescapeText = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, "$1");

/** a bookmark's lines, as they are inside its quote (without the `> `) */
export function bookmarkLines(b: Bookmark): string {
  const title = oneLine(b.title, BOOKMARK_TITLE_MAX);
  const description = oneLine(b.description, BOOKMARK_DESCRIPTION_MAX);
  const lines = [`[!BOOKMARK] ${b.url}`];
  if (b.image) lines.push(`![](/api/files/${b.image}/display)`);
  if (title) lines.push(`**${escapeText(title)}**`);
  if (description) lines.push(escapeText(description));
  return lines.join("\n");
}

/** a bookmark as the article's markdown keeps it */
export const bookmarkQuote = (b: Bookmark) => bookmarkLines(b).split("\n").map((line) => `> ${line}`).join("\n");

/** the bookmark a quote's text (its lines, without the `> `) is; null for any other quote */
export function bookmarkOf(text: string): Bookmark | null {
  const lines = text.replace(/\n+$/, "").split("\n").map((l) => l.trim());
  const first = BOOKMARK_LINE.exec(lines.shift() ?? "");
  const url = first && bookmarkAddress(first[1]!);
  if (!url) return null;
  const b: Bookmark = { url, title: "", description: "" };
  const image = lines[0] !== undefined ? IMAGE_LINE.exec(lines[0]) : null;
  if (image) { b.image = image[1]!; lines.shift(); }
  const title = lines[0] !== undefined ? TITLE_LINE.exec(lines[0]) : null;
  if (title) { b.title = oneLine(unescapeText(title[1]!), BOOKMARK_TITLE_MAX); lines.shift(); }
  if (lines.length > 0) {
    if (lines.length > 1 || !lines[0]) return null;
    // a line that is a picture (another site's) or a title out of place is not a description
    if (lines[0].startsWith("![") || TITLE_LINE.test(lines[0])) return null;
    b.description = oneLine(unescapeText(lines[0]), BOOKMARK_DESCRIPTION_MAX);
  }
  return b;
}

/** the address as people read it: percent-escapes decoded where they can be */
export function shownAddress(url: string): string {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}
