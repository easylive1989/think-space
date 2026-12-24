import { shiftDay, taipeiDayOf } from "@think/shared";

/** which group a question asked before is listed under, by the (Taipei) day it was last asked on */
export type ThreadDay = "today" | "yesterday" | "week" | "earlier";

/**
 * the questions asked before, in groups (今天、昨天、過去 7 天、更早), newest first in each; groups with none left out.
 * `now` is when they are listed.
 */
export function threadDays<T extends { updatedAt: number }>(threads: readonly T[], now: number): { day: ThreadDay; threads: T[] }[] {
  const today = taipeiDayOf(now);
  const yesterday = shiftDay(today, -1);
  const weekAgo = shiftDay(today, -6);
  const dayOf = (at: number): ThreadDay => {
    const d = taipeiDayOf(at);
    return d >= today ? "today" : d === yesterday ? "yesterday" : d >= weekAgo ? "week" : "earlier";
  };
  const groups = new Map<ThreadDay, T[]>();
  for (const thread of [...threads].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const day = dayOf(thread.updatedAt);
    groups.set(day, [...(groups.get(day) ?? []), thread]);
  }
  return (["today", "yesterday", "week", "earlier"] as const).flatMap((day) => (groups.has(day) ? [{ day, threads: groups.get(day)! }] : []));
}
