/**
 * 文章的版本歷史 (docs/superpowers/specs/2026-12-05-article-history-design.md): what an article's past versions are, and
 * how one is stored. A body is cut into parts (a paragraph with the blank lines after it), and an article keeps each
 * part once however many of its versions have it: an edit of one paragraph stores only that paragraph.
 */

/** why a version was kept: the owner's edit, AI 生成 (or the connector's proposal) applied, a version restored, other */
export type ArticleVersionCause = "edit" | "ai" | "restore" | "other";

/** a past version, as the list shows it */
export interface ArticleVersionItem {
  id: string;
  /** when its words were written (the article's updatedAt then) */
  at: number;
  /** when they were replaced and kept here */
  keptAt: number;
  cause: ArticleVersionCause;
  title: string;
  /** its UTF-8 size */
  bytes: number;
}

export interface ArticleVersion extends ArticleVersionItem { body: string }

/** a version's words made again exactly: its parts joined */
export function articleParts(body: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (;;) {
    const blank = body.indexOf("\n\n", start);
    if (blank < 0) break;
    let end = blank;
    while (body[end] === "\n") end++;
    // \r\n\r\n: the \r before a newline goes with it
    parts.push(body.slice(start, end));
    start = end;
  }
  if (start < body.length) parts.push(body.slice(start));
  return parts;
}

/** cyrb53: a quick 53-bit hash of a part's words (only to find it again; the words are compared too) */
export function partHash(text: string): number {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** UTF-8 bytes of a string, without TextEncoder's copy */
export function utf8Bytes(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < text.length) { n += 4; i++; }
    else n += 3;
  }
  return n;
}
