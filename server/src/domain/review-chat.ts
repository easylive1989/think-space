import { MENTION_RE } from "@think/shared";
import type { DayActivity, ReviewSettings } from "./daily-review";

/**
 * 和 AI 一起回顧 (2026-12-23, Paul; docs/superpowers/specs/2026-12-23-review-chat-design.md): opening the site, the owner
 * is asked whether to go over a day with the AI, one question at a time; what they say becomes a note. The asking costs
 * no AI: it only reads what the server has (the AI keys are in the browser, ADR 0026).
 */

/** a day's review is offered this long after it was made, no longer */
export const REVIEW_INVITE_MS = 48 * 3_600_000;
/** the folder of 文件 the notes go in (made the first time) */
export const REVIEW_FOLDER = "回顧";
/** the questions a review plans at least and at most */
export const REVIEW_QUESTIONS_MIN = 3;
export const REVIEW_QUESTIONS_MAX = 5;

/** started: the owner began it; done: its note was saved; dismissed: 今天不用 */
export type ReviewChatState = "started" | "done" | "dismissed";

/** a day's review conversation, as the server keeps it */
export interface ReviewChat {
  state: ReviewChatState;
  /** the questions the AI said it would ask (plan_review) */
  planned?: number;
  /** the note it saved, and that note's version as it wrote it */
  noteId?: string;
  noteVersion?: number;
}

/** the day to ask about now: the newest review made with something in it, not two days old, not done or turned down */
export function inviteDay(
  latest: { day: string; madeAt: number } | undefined,
  chat: Pick<ReviewChat, "state"> | undefined,
  settings: ReviewSettings,
  now: number,
): string | undefined {
  if (!settings.enabled || !settings.invite || !latest) return undefined;
  if (now - latest.madeAt > REVIEW_INVITE_MS) return undefined;
  if (chat && chat.state !== "started") return undefined;
  return latest.day;
}

/** 12/22 的回顧 */
export function reviewChatName(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} 的回顧`;
}

export interface ActivityCounts { articles: number; books: number; spaces: number; highlights: number; notes: number }

export const activityCounts = (a: DayActivity): ActivityCounts => ({
  articles: a.articles.length, books: a.books.length, spaces: a.spaces.length, highlights: a.highlights.length, notes: a.notes.length,
});

/** a mention of what is not there (an id the model made up) is written as its words */
export function knownMentions(markdown: string, mentionable: (ids: string[]) => Set<string>): string {
  const ok = mentionable([...new Set([...markdown.matchAll(MENTION_RE)].map((m) => m[1]!))]);
  return markdown.replace(MENTION_RE, (whole, id: string, label: string) => (ok.has(id) ? whole : label));
}
