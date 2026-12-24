import { articleBlocks, articleHunks, type ArticlePick, type ArticleText } from "@think/shared";

/**
 * An article's proposal as the owner goes through it (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 2):
 * its places in the article's order (the title first), what stays between them, and what the owner said to each.
 */

/** 加了、刪了、改了 */
type PlaceKind = "add" | "del" | "chg";
/** what the owner said to a place: taken, or left out */
export type Decision = "yes" | "no";
export type Decisions = Readonly<Record<string, Decision>>;

/** one place a proposal changes: the title (`title`), or a run of the body's blocks (`h<n>`: hunk n of `articleHunks`) */
export interface ReviewPlace {
  key: string;
  kind: PlaceKind;
  /** markdown as it is, and as it would be (a title: its words) */
  old: string;
  new: string;
  /** which of the body's hunks; none: the title */
  hunk?: number;
}

/** the article from top to bottom: blocks nobody touches (markdown), and the places between them */
export type ReviewPart = { same: string } | { place: ReviewPlace };

const kindOf = (old: string, next: string): PlaceKind => (!old ? "add" : !next ? "del" : "chg");

export function reviewOf(before: ArticleText, after: ArticleText): { title?: ReviewPlace; parts: ReviewPart[]; places: ReviewPlace[] } {
  const title: ReviewPlace | undefined = before.title.trim() === after.title.trim() ? undefined
    : { key: "title", kind: "chg", old: before.title, new: after.title };
  const blocks = articleBlocks(before.body);
  const parts: ReviewPart[] = [];
  const places: ReviewPlace[] = title ? [title] : [];
  let from = 0;
  const same = (to: number) => { if (to > from) parts.push({ same: blocks.slice(from, to).join("\n\n") }); };
  articleHunks(before.body, after.body).forEach((hunk, i) => {
    same(hunk.at);
    const old = hunk.removed.join("\n\n");
    const next = hunk.added.join("\n\n");
    const place: ReviewPlace = { key: `h${i}`, kind: kindOf(old, next), old, new: next, hunk: i };
    parts.push({ place });
    places.push(place);
    from = hunk.at + hunk.removed.length;
  });
  same(blocks.length);
  return { ...(title ? { title } : {}), parts, places };
}

/** the places nothing was said to yet */
export const undecided = (places: readonly ReviewPlace[], decisions: Decisions): ReviewPlace[] => places.filter((p) => !decisions[p.key]);

/** the places taken, as the server is told them */
export function pickOf(places: readonly ReviewPlace[], decisions: Decisions): ArticlePick & { taken: number } {
  const taken = places.filter((p) => decisions[p.key] === "yes");
  return { title: taken.some((p) => p.hunk === undefined), hunks: taken.flatMap((p) => (p.hunk === undefined ? [] : [p.hunk])), taken: taken.length };
}

/** every place still open said the same to */
export function decideRest(places: readonly ReviewPlace[], decisions: Decisions, decision: Decision): Decisions {
  const next: Record<string, Decision> = {};
  for (const p of places) next[p.key] = decisions[p.key] ?? decision;
  return next;
}

/* ---- which words changed inside a place (drawn stronger; the blocks themselves are always marked) ---- */

/** a run of characters, as [from, to) */
export type Span = [number, number];

const WORD = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}_]+|\s+|[\s\S]/gu;
/** past this many compared pairs the words are not looked into: the blocks say enough */
const WORDS_TABLE_MAX = 400_000;

function tokens(text: string): { word: string; at: number }[] {
  const out: { word: string; at: number }[] = [];
  for (const m of text.matchAll(WORD)) out.push({ word: m[0], at: m.index });
  return out;
}

/**
 * the words only the old text has, and the ones only the new one has. Nothing at all when the two have little in
 * common (a rewritten paragraph is not a list of changed words) or are too long to compare quickly.
 */
export function changedWords(old: string, next: string): { removed: Span[]; added: Span[] } {
  const none = { removed: [], added: [] };
  const a = tokens(old);
  const b = tokens(next);
  let head = 0;
  while (head < a.length && head < b.length && a[head]!.word === b[head]!.word) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail]!.word === b[b.length - 1 - tail]!.word) tail++;
  const n = a.length - head - tail, m = b.length - head - tail;
  if (n * m > WORDS_TABLE_MAX) return none;
  const table: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i]![j] = a[head + i]!.word === b[head + j]!.word ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const real = (list: { word: string }[]) => list.filter((t) => t.word.trim()).length;
  const shared = head + tail + (table[0]?.[0] ?? 0);
  // less than half of the shorter one's words kept: rewritten
  if (shared * 2 < Math.min(a.length, b.length) || !real(a) || !real(b)) return none;
  const removed: Span[] = [];
  const added: Span[] = [];
  const push = (spans: Span[], t: { word: string; at: number }) => {
    const last = spans.at(-1);
    if (last && last[1] === t.at) last[1] = t.at + t.word.length;
    else spans.push([t.at, t.at + t.word.length]);
  };
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[head + i]!.word === b[head + j]!.word) { i++; j++; }
    else if (i < n && (j >= m || table[i + 1]![j]! >= table[i]![j + 1]!)) push(removed, a[head + i++]!);
    else push(added, b[head + j++]!);
  }
  const worth = (text: string) => (s: Span) => text.slice(s[0], s[1]).trim() !== "";
  return { removed: removed.filter(worth(old)), added: added.filter(worth(next)) };
}
