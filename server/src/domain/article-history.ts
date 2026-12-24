import type { ArticleVersionCause } from "@think/shared";

/**
 * When an article's words are kept as a version; which versions go is article-version-limits.ts (docs/superpowers/specs/2026-12-05-article-history-design.md).
 * What an article was before a write is kept, unless the owner is in the middle of editing it.
 */
export const HISTORY_LIMITS = {
  /** words replaced sooner than this while the owner edits were a step in between, not a version */
  settledMs: 10 * 60_000,
  /** but one is kept an hour while the owner goes on editing */
  checkpointMs: 60 * 60_000,
} as const;

export function keepsVersion(
  before: { body: string; updatedAt: number },
  write: { now: number; cause: ArticleVersionCause; lastKeptAt?: number },
): boolean {
  if (!before.body.trim()) return false;
  if (write.cause !== "edit" || write.lastKeptAt === undefined) return true;
  if (write.now - before.updatedAt >= HISTORY_LIMITS.settledMs) return true;
  return before.updatedAt - write.lastKeptAt >= HISTORY_LIMITS.checkpointMs;
}
