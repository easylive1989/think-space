import { MENTION_RE, shiftDay } from "@think/shared";
import { lastReviewDay, type DayActivity } from "./day-activity";
import { DomainError } from "./errors";
import { oneLine } from "./todo";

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
  /** the todos the AI offered at its end, last */
  offer?: TodoOffer;
  /** the words of every todo offered and answered that day, taken or not: not offered again */
  settled?: string[];
  /** the todos asked about at its start (their ids), and whether the owner said */
  asks?: { id: string; answered?: boolean }[];
}

/** todos a review offers at most at once */
export const OFFER_MAX = 3;
/** and at most as many wait for an answer, when it offers more before the others were answered */
export const WAITING_MAX = 6;
/** how many answered ones a day remembers */
const SETTLED_MAX = 60;

export interface OfferedTodo { text: string; sourceId?: string }
export interface TodoOffer {
  id: string;
  items: OfferedTodo[];
  /** how many of them the owner took; absent while it waits for an answer */
  added?: number;
}

/** the same todo, however it is spaced, capitalized or punctuated as a sentence ("C#" and "1.5" keep theirs) */
const sameWords = (text: string) => text.toLowerCase().replace(/[\s，。、；：！？「」『』《》〈〉（）()"'“”‘’…]+|[.,!?;:]+(?=\s|$)/gu, "") || text;

/** the todos offered that day that wait for an answer */
export const waitingTodos = (chat: ReviewChat | undefined): readonly OfferedTodo[] => (chat?.offer && chat.offer.added === undefined ? chat.offer.items : []);

/**
 * The AI offers todos (docs/superpowers/specs/2026-12-30-review-todos-design.md, Task 2): left out are the ones on the
 * list already (`open`: their words), answered before that day, or said twice. What waits for an
 * answer stays, and what is new goes after it.
 */
export function offerTodos(chat: ReviewChat, id: string, items: readonly OfferedTodo[], open: readonly string[]): { chat: ReviewChat; leftOut: string[] } {
  const waiting = waitingTodos(chat);
  const known = new Set([...open, ...(chat.settled ?? []), ...waiting.map((w) => w.text)].map(sameWords));
  const offered: OfferedTodo[] = [];
  const leftOut: string[] = [];
  for (const { text: words, sourceId } of items) {
    const text = oneLine(words);
    if (known.has(sameWords(text)) || waiting.length + offered.length >= WAITING_MAX) { leftOut.push(text); continue; }
    known.add(sameWords(text));
    offered.push({ text, ...(sourceId ? { sourceId } : {}) });
  }
  return { chat: offered.length ? { ...chat, offer: { id, items: [...waiting, ...offered] } } : chat, leftOut };
}

/**
 * The owner's answer: the ones chosen (`n`: which of the offer), in their own words by now. DomainError "offer_gone":
 * answered already, or another one was offered since; "invalid_choice": the offer has no such one.
 */
export function answerOffer(chat: ReviewChat | undefined, id: string, chosen: readonly { n: number; text: string }[]): { chat: ReviewChat; todos: OfferedTodo[] } {
  const offer = chat?.offer;
  if (!chat || !offer || offer.id !== id || offer.added !== undefined) throw new DomainError("offer_gone");
  const todos = chosen.map(({ n, text }) => {
    const item = offer.items[n];
    if (!item) throw new DomainError("invalid_choice");
    return { ...item, text };
  });
  const settled = [...(chat.settled ?? []), ...offer.items.map((i) => i.text)].slice(-SETTLED_MAX);
  return { chat: { ...chat, offer: { ...offer, added: todos.length }, settled }, todos };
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

/** 12/22 */
function shortDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

/** 12/22 的回顧 */
export const reviewChatName = (day: string) => `${shortDay(day)} 的回顧`;

/**
 * A review note's title, which the AI has no say in: 12/22 回顧. One saved beside the day's last one (`besides`: that
 * one's title) is numbered: 12/22 回顧（2）, （3）.
 */
export function reviewNoteTitle(day: string, besides?: string): string {
  const title = `${shortDay(day)} 回顧`;
  if (besides === undefined) return title;
  const n = besides.startsWith(`${title}（`) ? Number(/（(\d+)）$/.exec(besides)?.[1] ?? 1) : 1;
  return `${title}（${n + 1}）`;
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
