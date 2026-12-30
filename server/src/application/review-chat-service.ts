import { isDay, type ReviewInvite } from "@think/shared";
import { dayBounds, isEmptyActivity } from "../domain/day-activity";
import { DomainError } from "../domain/errors";
import type { DayActivityStore, ReviewChatStore, TodoRepository } from "../domain/repositories";
import { activityCounts, answerOffer, inviteDays, stillAsked, type TodoOffer } from "../domain/review-chat";
import { newTodo } from "../domain/todo";
import type { UnitOfWork } from "./unit-of-work";

/**
 * 和 AI 一起回顧 (docs/superpowers/specs/2026-12-23-review-chat-design.md): whether to ask the owner, opening the site, to
 * go over a day with the AI; the conversation itself is an AI thread (agent-tools/review-agent.ts)
 */
export interface ReviewChatService {
  /** the day to ask about now, and what it had; null: nothing to ask. Reads only what the server has: no AI */
  invite(): ReviewInvite | null;
  /** 今天不用: that day is not asked about again (on any device). DomainError "invalid_day" */
  dismiss(day: string): void;
  /** what a day's conversation planned and saved, and the todos it offered */
  about(day: string): { planned?: number; noteId?: string; offer?: TodoOffer };
  /**
   * the todos chosen of what a day's review offered go on the list, all of them or none (none chosen: 都不用); how many.
   * DomainError "offer_gone" (answered already, or offered anew since), "invalid_choice"
   */
  answerTodos(day: string, offer: string, chosen: readonly { n: number; text: string }[]): number;
}

export function createReviewChatService(deps: {
  uow: UnitOfWork;
  days: DayActivityStore;
  chats: ReviewChatStore;
  todos: TodoRepository;
  now: () => number;
  newId: () => string;
}): ReviewChatService {
  const { days, chats } = deps;
  return {
    invite() {
      if (!days.settings().invite) return null;
      const now = deps.now();
      for (const day of inviteDays(now)) {
        const activity = days.activity(day, dayBounds(day), now);
        if (isEmptyActivity(activity)) continue;
        return stillAsked(chats.chat(day)) ? { day, counts: activityCounts(activity) } : null;
      }
      return null;
    },

    dismiss(day) {
      if (!isDay(day)) throw new DomainError("invalid_day");
      deps.uow.run(() => {
        const chat = chats.chat(day);
        if (chat?.state === "done") return;
        chats.put(day, { ...chat, state: "dismissed" }, deps.now());
      });
    },

    about(day) {
      const chat = isDay(day) ? chats.chat(day) : undefined;
      return { ...(chat?.planned ? { planned: chat.planned } : {}), ...(chat?.noteId ? { noteId: chat.noteId } : {}), ...(chat?.offer ? { offer: chat.offer } : {}) };
    },

    answerTodos(day, offer, chosen) {
      const now = deps.now();
      return deps.uow.run(() => {
        const { chat, todos } = answerOffer(chats.chat(day), offer, chosen);
        // the list has the newest first: added from the last, they stand as they were offered
        for (const { text, sourceId } of [...todos].reverse()) deps.todos.add(newTodo(deps.newId(), text, now, { day, ...(sourceId ? { sourceId } : {}) }));
        chats.put(day, chat, now);
        return todos.length;
      });
    },
  };
}
