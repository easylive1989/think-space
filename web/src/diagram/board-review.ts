import { boardChanges, declinedWith, type BoardChange, type BoardPlace, type BoardProposalView, type ElementInput, type ElementRecord } from "@think/shared";
import type { DiagramItem, Local } from "./element-doc";

/**
 * A board's proposal looked at on the diagram itself (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 4):
 * the diagram is drawn as proposed, what it deletes still there, and each change marked; the owner leaves some out
 * before applying the rest.
 */

/** one of a proposal's changes as the review shows it */
export interface ReviewStep extends BoardChange {
  /** left out: by the owner, or because it cannot be without one that is */
  declined: boolean;
}

/** the diagram as proposed: what is added and changed as it would be, what is deleted as it is */
export function reviewItems<T extends DiagramItem>(
  all: readonly Local<T>[], p: Pick<BoardProposalView, "before" | "after">, itemsOf: (elements: ElementRecord[]) => T[],
): Local<T>[] {
  const out = new Map(all.filter((e) => !e.deleted).map((e) => [e.id, e]));
  const proposed = Object.values(p.after).filter((e): e is ElementInput => e !== null);
  for (const item of itemsOf(proposed.map((e) => ({ ...e, spaceId: "", version: 0, updatedAt: 0 })))) {
    out.set(item.id, { ...item, v: out.get(item.id)?.v ?? 0 });
  }
  return [...out.values()];
}

/** a proposal's changes in the order they are stepped through, each with whether it is left out. `board`: what the board has */
export function reviewSteps(p: Pick<BoardProposalView, "before" | "after">, declined: Iterable<string>, board: readonly BoardPlace[] = []): ReviewStep[] {
  const out = declinedWith(p, declined, board);
  return boardChanges(p).map((c) => ({ ...c, declined: out.has(c.id) }));
}

/** what the owner said to leave out, without what made `id` left out (itself, or one it cannot be without) */
export function reopened(p: Pick<BoardProposalView, "before" | "after">, declined: readonly string[], id: string, board: readonly BoardPlace[] = []): string[] {
  let left = declined.filter((d) => !declinedWith(p, [d], board).has(id));
  // (some leave it out only together: the last ones said are let go until it is back)
  while (left.length && declinedWith(p, left, board).has(id)) left = left.slice(0, -1);
  return left;
}

const SAFE_ID = /^[\w-]+$/;
const COLORS = { added: "var(--ok)", changed: "var(--warn)", removed: "var(--danger)" };
const SIGNS = { added: "+", changed: "~", removed: "−" };

/**
 * The marks as a style sheet: the views draw every node and link with its id (`data-node`, `data-link`, a mind map's
 * `data-id`), so a change is marked there without the views knowing of proposals. A colour and a sign each (never the
 * colour alone); what is deleted is struck through and dashed, what is left out faded, the one looked at ringed.
 */
export function reviewCss(steps: readonly ReviewStep[], current: string | null): string {
  const rules: string[] = [];
  for (const s of steps) {
    if (!SAFE_ID.test(s.id)) continue;
    const node = `.diagram-reviewing :is([data-node="${s.id}"], .mind-node[data-id="${s.id}"])`;
    const link = `.diagram-reviewing [data-link="${s.id}"]`;
    const color = COLORS[s.change];
    rules.push(
      `${node} { outline: 2px solid ${color}; outline-offset: 3px; cursor: pointer;${s.change === "removed" ? " text-decoration: line-through;" : ""}${s.declined ? " opacity: 0.4;" : ""} }`,
      `${node}::before { content: "${SIGNS[s.change]}"; position: absolute; left: -12px; top: -12px; z-index: 1; display: grid; place-items: center; width: 18px; height: 18px; border-radius: var(--radius-full); background: ${color}; color: var(--gray-0); font: 700 var(--text-xs)/1 ui-monospace, monospace; text-decoration: none; }`,
      `${link} :is(.loop-line, .loop-delay) { stroke: ${color}; stroke-width: 2.4;${s.change === "removed" ? " stroke-dasharray: 3 5;" : ""} }`,
      `${link} { color: ${color};${s.declined ? " opacity: 0.4;" : ""} }`,
      `${link} .loop-sign { fill: ${color}; }`,
    );
    if (s.id === current) {
      rules.push(`${node} { box-shadow: 0 0 0 7px var(--blue-200); }`, `${link} .loop-line { stroke-width: 4; }`);
    }
  }
  return rules.join("\n");
}
