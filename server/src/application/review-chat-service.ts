import { isDay, type ReviewInvite } from "@think/shared";
import { dayBounds, isEmptyActivity } from "../domain/daily-review";
import { DomainError } from "../domain/errors";
import type { DailyReviewStore, ReviewChatStore } from "../domain/repositories";
import { activityCounts, inviteDay } from "../domain/review-chat";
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
  /** what a day's conversation planned and saved */
  about(day: string): { planned?: number; noteId?: string };
}

export function createReviewChatService(deps: {
  uow: UnitOfWork;
  reviews: DailyReviewStore;
  chats: ReviewChatStore;
  now: () => number;
}): ReviewChatService {
  const { reviews, chats } = deps;
  return {
    invite() {
      const now = deps.now();
      const settings = reviews.settings();
      const latest = chats.latestReview();
      const day = inviteDay(latest, latest && chats.chat(latest.day), settings, now);
      if (!day) return null;
      const activity = reviews.activity(day, dayBounds(day, settings), now);
      return isEmptyActivity(activity) ? null : { day, counts: activityCounts(activity) };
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
      return { ...(chat?.planned ? { planned: chat.planned } : {}), ...(chat?.noteId ? { noteId: chat.noteId } : {}) };
    },
  };
}
