import type { AgentJob } from "@think/shared";

/**
 * 和 AI 一起回顧 (docs/superpowers/specs/2026-12-23-review-chat-design.md 2): where a day's conversation is. The first
 * message begins it and is answered with the first question; each answer after is answered with the next.
 */
export type ReviewProgress = { kind: "done" } | { kind: "asking"; n: number; left?: number } | { kind: "none" };

/** which question is asked now, and about how many are left of the ones planned; done once its note is saved */
export function reviewProgress(jobs: readonly Pick<AgentJob, "id" | "status">[], planned: number | undefined, noted: boolean): ReviewProgress {
  if (noted) return { kind: "done" };
  // a message that failed or was stopped asked nothing
  const n = jobs.filter((j) => j.status === "running" || j.status === "done").length;
  if (n === 0) return { kind: "none" };
  return planned ? { kind: "asking", n: Math.min(n, planned), left: Math.max(0, planned - n) } : { kind: "asking", n };
}

/** the message that saved the day's note: its tool ran well (the newest one, when it was saved again) */
export function savedNoteJob(jobs: readonly Pick<AgentJob, "id" | "steps">[]): string | undefined {
  return lastWith(jobs, "save_review_note");
}
/**
 * the message the day's todos stand under: the newest that offered some, once it is over (one still running leaves them
 * where they are). None (the server stopped before its steps were kept, or it is long gone): the last one, while they wait
 */
export function offeredTodosJob(jobs: readonly Pick<AgentJob, "id" | "steps" | "status">[], waiting: boolean): string | undefined {
  const over = jobs.filter((j) => j.status !== "running");
  return lastWith(over, "propose_todos") ?? (waiting ? over.at(-1)?.id : undefined);
}

/** the message the todos asked about stand under: the first that was answered */
export const askedTodosJob = (jobs: readonly Pick<AgentJob, "id" | "status">[]): string | undefined => jobs.find((j) => j.status === "done")?.id;

const lastWith = (jobs: readonly Pick<AgentJob, "id" | "steps">[], tool: string) =>
  [...jobs].reverse().find((j) => j.steps.some((s) => s.tool === tool && s.ok))?.id;

export { shortDay } from "../shell/review-day";
