/**
 * What AI 生成 proposes to change in an article (docs/superpowers/specs/2026-12-02-ai-proposals-design.md): the article
 * before and after as blocks (split at blank lines, never inside a code fence), and the runs of blocks that differ
 * (hunks). Compared by blocks, never by characters, so a long article stays quick.
 */
import { blockRuns, pickBlocks, type BlockRun } from "./block-pick";

/** an article's words as a proposal keeps them */
export interface ArticleText { title: string; body: string }

/** a run of blocks that differ: `removed` (the old ones, from block `at` of the old body) become `added` */
export interface ArticleHunk { at: number; removed: string[]; added: string[] }

/** a code fence: three or more of ` or ~, closed by at least as many of the same */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** the body's blocks as they are written (a line's trailing spaces kept: two of them are a line break) */
function rawBlocks(body: string): string[] {
  const blocks: string[] = [];
  let block: string[] = [];
  let fence: string | null = null;
  const end = () => {
    if (block.length) blocks.push(block.join("\n"));
    block = [];
  };
  for (const line of body.split("\n")) {
    const mark = FENCE.exec(line)?.[1];
    if (mark && fence === null) fence = mark;
    else if (mark && fence !== null && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
    else if (fence === null && !line.trim()) { end(); continue; }
    block.push(line);
  }
  end();
  return blocks;
}

const trimmed = (block: string) => block.split("\n").map((line) => line.trimEnd()).join("\n");
/** a body written with CRLF keeps its line ends (each block's lines still end in \r) */
const lineEnd = (body: string) => (body.includes("\r\n") ? "\r\n" : "\n");

/** the body's blocks: split at blank lines, a fenced code block whole */
export const articleBlocks = (body: string): string[] => rawBlocks(body).map(trimmed);

/** past this an LCS table is too big to be quick: the whole middle is one hunk */
const TABLE_MAX = 4_000_000;

/** where two lists of blocks differ (proved: block-pick.ts), by their longest common part */
function runsOf(a: readonly string[], b: readonly string[]): BlockRun[] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const n = x.length, m = y.length;
  if (!n && !m) return [];
  /** how to walk both lists: 0 a block kept, 1 an old one goes, 2 a new one comes */
  const steps: number[] = new Array<number>(head).fill(0);
  let i = 0, j = 0;
  if (n * m <= TABLE_MAX) {
    const table: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) table[i]![j] = x[i] === y[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
    while (i < n && j < m) {
      if (x[i] === y[j]) { steps.push(0); i++; j++; }
      else if (table[i + 1]![j]! >= table[i]![j + 1]!) { steps.push(1); i++; }
      else { steps.push(2); j++; }
    }
  }
  for (; i < n; i++) steps.push(1);
  for (; j < m; j++) steps.push(2);
  for (let k = 0; k < tail; k++) steps.push(0);
  return blockRuns(a, b, steps);
}

/** the runs of blocks that differ between two bodies, in order */
export function articleHunks(before: string, after: string): ArticleHunk[] {
  const a = articleBlocks(before);
  const b = articleBlocks(after);
  /** how far the new body's blocks are ahead of the old one's, before this run */
  let ahead = 0;
  return runsOf(a, b).map(({ at, removed, added }) => {
    const from = at + ahead;
    ahead += added - removed;
    return { at, removed: a.slice(at, at + removed), added: b.slice(from, from + added) };
  });
}

/** how many places a proposal changes: the body's hunks, and one more for another title */
export const articlePlaces = (before: ArticleText, after: ArticleText): number =>
  articleHunks(before.body, after.body).length + (before.title.trim() === after.title.trim() ? 0 : 1);

/** which of a proposal's places: its title, and its body's hunks by their place in `articleHunks` */
export interface ArticlePick { title: boolean; hunks: readonly number[] }

/**
 * the article with only the picked places of a proposal in it: the rest is as it was. Every place picked is the
 * proposal itself, none the article as it was; in between the body is put together from both sides' blocks.
 */
export function articlePicked(before: ArticleText, after: ArticleText, pick: ArticlePick): ArticleText {
  const title = pick.title ? after.title : before.title;
  const runs = runsOf(articleBlocks(before.body), articleBlocks(after.body));
  const picked = new Set(pick.hunks.filter((i) => Number.isInteger(i) && i >= 0 && i < runs.length));
  if (picked.size === runs.length) return { title, body: after.body };
  if (!picked.size) return { title, body: before.body };
  // the blocks as they are written: the same ones as compared, but for spaces at a line's end
  const out = pickBlocks(rawBlocks(before.body), rawBlocks(after.body), runs, picked);
  const nl = lineEnd(before.body);
  const body = out.map((block) => block.replace(/\r$/, "")).join(nl + nl);
  // the article's last line end stays as it was
  return { title, body: /\n$/.test(before.body) ? body + nl : body };
}
