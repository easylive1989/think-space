import { markdownAsText } from "@think/shared";

/**
 * Where AI 生成 changed an article (docs/superpowers/specs/2026-11-25-ai-agent-design.md 4.2): the new body's blocks
 * (split at blank lines) that the old one does not have in the same order (an LCS of the two), as the words a reader
 * sees. The page marks the blocks showing those words.
 */

const blocks = (body: string) => body.split(/\n[ \t]*\n/).map((b) => b.trim()).filter(Boolean);

/** the new blocks, in their order: changed or added ones (a long article is compared by its blocks, never by its characters) */
export function changedBlocks(before: string, after: string): string[] {
  const a = blocks(before);
  const b = blocks(after);
  // past this, an LCS table is too big to be quick: every block of the new one that the old one has not is changed
  if (a.length * b.length > 4_000_000) {
    const had = new Set(a);
    return b.filter((x) => !had.has(x));
  }
  const n = a.length, m = b.length;
  const table: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  }
  const changed: string[] = [];
  let i = 0, j = 0;
  while (j < m) {
    if (i < n && a[i] === b[j]) { i++; j++; } else if (i < n && table[i + 1]![j]! >= table[i]![j + 1]!) i++;
    else changed.push(b[j++]!);
  }
  return changed;
}

const squeeze = (s: string) => s.replace(/\s+/g, "");

/** marks the page's blocks that show the changed ones' words (ai-changed: a tint that fades); the first, to scroll to */
export function markChanged(root: Element, changed: readonly string[]): Element | null {
  const words = changed.map((md) => squeeze(markdownAsText(md))).filter((w) => w.length > 0);
  if (!words.length) return null;
  let first: Element | null = null;
  for (const el of root.children) {
    const seen = squeeze(el.textContent ?? "");
    if (!seen) continue;
    if (words.some((w) => seen.includes(w.slice(0, 40)) || w.includes(seen))) {
      el.classList.remove("ai-changed");
      // the animation starts again when it is marked again
      void (el as HTMLElement).offsetWidth;
      el.classList.add("ai-changed");
      first ??= el;
    }
  }
  return first;
}
