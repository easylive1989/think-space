import { ARTICLE_CONTEXT, type ArticleLocator } from "@think/shared";

const SPACE = /\s/;
/** text as an article locator counts it: every space and line break taken out */
export const withoutSpaces = (s: string) => s.replace(/\s+/g, "");

/**
 * An article's text as it reads (its text nodes, in order), every space and line break taken out; and for each of its
 * characters, the text node and place in it the character is at, to make ranges of the page from places in the text.
 */
export interface ArticleText {
  text: string;
  /** the page's range of text[start, end) */
  range(start: number, end: number): Range;
}

/** what is drawn into an article and is none of its words: a board embedded in it (reader/BoardEmbed.tsx), a formula, a part's gist (reader/ArticleGists.tsx) */
const NOT_WORDS = ".board-embed, .math, .gist-slot";
const outsideWords = (node: Node) =>
  (node.parentElement?.closest(NOT_WORDS) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT);
const textWalker = (root: Node) => root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: outsideWords });

export function articleText(root: Node): ArticleText {
  const nodes: Text[] = [];
  const parts: string[] = [];
  const nodeOf: number[] = [];
  const offsetOf: number[] = [];
  const walker = textWalker(root);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const node = n as Text;
    const data = node.data;
    let kept = "";
    for (let i = 0; i < data.length; i++) {
      const c = data[i]!;
      if (SPACE.test(c)) continue;
      kept += c;
      nodeOf.push(nodes.length);
      offsetOf.push(i);
    }
    if (kept) {
      nodes.push(node);
      parts.push(kept);
    }
  }
  const text = parts.join("");
  return {
    text,
    range(start, end) {
      const range = root.ownerDocument!.createRange();
      const last = Math.max(end - 1, start);
      range.setStart(nodes[nodeOf[start]!]!, offsetOf[start]!);
      range.setEnd(nodes[nodeOf[last]!]!, offsetOf[last]! + 1);
      return range;
    },
  };
}

/** how many characters of the page's text (spaces taken out) come before a point in it */
function textBefore(root: Node, node: Node, offset: number): number {
  const point = root.ownerDocument!.createRange();
  point.setStart(node, offset);
  let n = 0;
  const walker = textWalker(root);
  for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
    if (t === node) return n + withoutSpaces(t.data.slice(0, offset)).length;
    // a text node after the point: it is past where the words are counted to
    if (point.comparePoint(t, 0) > 0) return n;
    n += withoutSpaces(t.data).length;
  }
  return n;
}

/**
 * Where selected words are in an article (the page `root` shows), for a highlight of them: where `quote` (as kept:
 * maybe cut short) starts in the text with its spaces taken out, and the text just before and after it.
 */
export function articleLocator(root: Node, range: Range, quote: string): ArticleLocator | null {
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  const length = withoutSpaces(quote).length;
  if (length === 0) return null;
  const { text } = articleText(root);
  const start = textBefore(root, range.startContainer, range.startOffset);
  const end = Math.min(start + length, text.length);
  return {
    kind: "article", start,
    prefix: text.slice(Math.max(0, start - ARTICLE_CONTEXT), start),
    suffix: text.slice(end, end + ARTICLE_CONTEXT),
  };
}

/** how many characters at the end of a and b are the same */
function sameEnd(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}
/** how many characters at the start of a and b are the same */
function sameStart(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/**
 * Finds a highlight's words in an article's text (spaces taken out) again, after edits: where they are, or null when
 * the article no longer has them (原文已改). Where they are more than once, the place whose text before and after is
 * most like the highlight's wins; of equally like places, the one nearest where it was.
 */
export function anchorQuote(text: string, quote: string, at: ArticleLocator): { start: number; end: number } | null {
  const q = withoutSpaces(quote);
  if (!q) return null;
  let best: { start: number; score: number; distance: number } | null = null;
  for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + 1)) {
    const score = sameEnd(text.slice(Math.max(0, i - ARTICLE_CONTEXT), i), at.prefix)
      + sameStart(text.slice(i + q.length, i + q.length + ARTICLE_CONTEXT), at.suffix);
    const distance = Math.abs(i - at.start);
    if (!best || score > best.score || (score === best.score && distance < best.distance)) best = { start: i, score, distance };
  }
  return best && { start: best.start, end: best.start + q.length };
}
