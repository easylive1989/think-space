/**
 * 文章裡的數學公式 (2026-11-30, Paul: "文章內可以寫數學公式嗎"): LaTeX between dollar signs, as GitHub and Obsidian
 * read it, so an article exported there still shows its formulas.
 *
 *   inline   `$\sqrt{a}$`   the opening $ not followed by a space, the closing one not after a space nor before a
 *                          digit, on one line and not empty; `\$` is a dollar sign. So `$100 和 $200` is no formula.
 *   block    `$$…$$`        a block of its own: `$$x$$` on a line, or `$$`, lines of LaTeX, `$$`
 *
 * One definition for the article's page and editor (web/src/cards/markdown.ts, math-node.ts) and the translation
 * that must leave formulas as they are (server/src/domain/translation.ts). Linear-time, no lookbehind.
 */

/**
 * one character of a formula that may stand at its edge: not a space, nor a dollar; `\x` (an escape) is one. No
 * backtick, inside either: a formula never runs into inline code (`$5 and \`$x$\`` is money, then code)
 */
const EDGE = "(?:\\\\[^\\n]|[^\\s\\\\$`])";
/** one character inside a formula: anything but a line break or a dollar; `\x` is one (`\$` a dollar sign) */
const INSIDE = "(?:\\\\[^\\n]|[^\\\\$`\\n])";

/** a formula's dollars and LaTeX (its LaTeX the first group), without what may follow it */
export const MATH_TYPED = `\\$(${EDGE}(?:${INSIDE}*?${EDGE})?)\\$`;
/** an inline formula (its LaTeX the first group), unanchored */
export const INLINE_MATH_SOURCE = `${MATH_TYPED}(?!\\d)`;
/** a block formula, from its line's start to the end of its closing `$$` line (its LaTeX the first group) */
export const MATH_BLOCK_SOURCE = "^ {0,3}\\$\\$([\\s\\S]*?)\\$\\$[ \\t]*(?:\\n|$)";

const INLINE_AT_START = new RegExp(`^${INLINE_MATH_SOURCE}`);
const BLOCK_AT_START = new RegExp(MATH_BLOCK_SOURCE);
const ANY = new RegExp(`${INLINE_MATH_SOURCE}|^ {0,3}\\$\\$`, "m");

export interface MathAt { raw: string; tex: string }

/** the inline formula `src` starts with, or null */
export function inlineMathAt(src: string): MathAt | null {
  const m = INLINE_AT_START.exec(src);
  return m ? { raw: m[0], tex: m[1]! } : null;
}

/** the block formula `src` starts with (to the end of its closing line), or null */
export function mathBlockAt(src: string): MathAt | null {
  const m = BLOCK_AT_START.exec(src);
  if (!m) return null;
  const tex = m[1]!.trim();
  return tex ? { raw: m[0], tex } : null;
}

/** whether markdown may have a formula (to load what draws them only for an article that has one) */
export const hasMath = (md: string) => ANY.test(md);

/** a formula as an article's markdown keeps it */
export const inlineMath = (tex: string) => `$${tex}$`;
export const mathBlock = (tex: string) => (tex.includes("\n") ? `$$\n${tex}\n$$` : `$$${tex}$$`);

/**
 * LaTeX as typed into the editor's 公式 box, which may come with its dollars (copied from a page that writes them):
 * `$x$` is `x`, and `$$x$$` is `x` on a line of its own; anything else is the LaTeX itself
 */
export function unwrapMath(typed: string): { tex: string; display?: boolean } {
  const source = typed.trim();
  const block = /^\$\$([\s\S]*)\$\$$/.exec(source);
  if (block && block[1]!.trim()) return { tex: block[1]!.trim(), display: true };
  const inline = /^\$([^$][\s\S]*)\$$/.exec(source);
  if (inline && inline[1]!.trim() && !inline[1]!.endsWith("\\")) return { tex: inline[1]!.trim() };
  return { tex: source };
}
