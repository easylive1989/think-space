import { MENTION_RE, shiftDay } from "@think/shared";
import { lastReviewDay, type DayActivity } from "./day-activity";

/**
 * 和 AI 一起回顧 (2026-12-23, Paul; docs/superpowers/specs/2026-12-23-review-chat-design.md): opening the site, the owner
 * is asked whether to go over a day with the AI, one question at a time; what they say becomes a note. The asking costs
 * no AI: it only reads what the server has (the AI keys are in the browser, ADR 0026).
 */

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

/** the days that may be asked about now, the newest first: the last one over, and the one before it when that had nothing */
export const inviteDays = (now: number): [string, string] => {
  const last = lastReviewDay(now);
  return [last, shiftDay(last, -1)];
};

/** a day is asked about until its note is saved or it is turned down */
export const stillAsked = (chat: Pick<ReviewChat, "state"> | undefined) => !chat || chat.state === "started";

/** whether a day can be gone over: it is over and had something, or its conversation was begun (what it had may be gone) */
export const canReview = (day: string, now: number, chat: Pick<ReviewChat, "state"> | undefined, hadSomething: () => boolean) =>
  (!!chat && chat.state !== "dismissed") || (day <= lastReviewDay(now) && hadSomething());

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
