import { isDay, type ReviewAsk, type ReviewInvite, type TodoState } from "@think/shared";
import { dayBounds, isEmptyActivity } from "../domain/day-activity";
import { DomainError } from "../domain/errors";
import type { DayActivityStore, ReviewChatStore, TodoRepository } from "../domain/repositories";
import { activityCounts, answerOffer, inviteDays, stillAsked, type TodoOffer } from "../domain/review-chat";
import { askingNow, changeTodo, newTodo, type Todo } from "../domain/todo";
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
  /** what a day's conversation planned and saved, the todos it asked about at its start and the ones it offered */
  about(day: string): { planned?: number; noteId?: string; offer?: TodoOffer; asks?: ReviewAsk[] };
  /**
   * the todos chosen of what a day's review offered go on the list, all of them or none (none chosen: 都不用); how many.
   * DomainError "offer_gone" (answered already, or offered anew since), "invalid_choice"
   */
  answerTodos(day: string, offer: string, chosen: readonly { n: number; text: string }[]): number;
  /**
   * what the owner says of a todo the day's review asked about: done, dropped, or still to do ("open": nothing of it
   * changes, unless it had ended). `ok: false` with what is there when it was changed since `base`; undefined for one
   * that day did not ask about
   */
  answerAsk(day: string, id: string, base: number, state: TodoState): { ok: boolean; todo: Todo } | undefined;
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
        const chat = chats.chat(day);
        if (!stillAsked(chat)) return null;
        // (begun already: what it asks about was said then)
        const asks = !chat && deps.todos.toAsk(askingNow(now)).length > 0;
        return { day, counts: activityCounts(activity), ...(asks ? { todos: deps.todos.open().length } : {}) };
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
      const asks = (chat?.asks ?? []).flatMap(({ id, answered }) => {
        const todo = deps.todos.get(id);
        return todo ? [{ todo, ...(answered || todo.state !== "open" ? { answered: true } : {}) }] : [];
      });
      return { ...(asks.length ? { asks } : {}), ...(chat?.planned ? { planned: chat.planned } : {}), ...(chat?.noteId ? { noteId: chat.noteId } : {}), ...(chat?.offer ? { offer: chat.offer } : {}) };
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

    answerAsk(day, id, base, state) {
      const now = deps.now();
      return deps.uow.run(() => {
        const chat = chats.chat(day);
        const current = chat?.asks?.some((a) => a.id === id) ? deps.todos.get(id) : undefined;
        if (!chat || !current) return undefined;
        if (current.version !== base) return { ok: false, todo: current };
        const todo = state === current.state ? current : changeTodo(current, { state }, now);
        if (todo !== current) deps.todos.save(todo);
        chats.put(day, { ...chat, asks: chat.asks!.map((a) => (a.id === id ? { id, answered: true } : a)) }, now);
        return { ok: true, todo };
      });
    },
  };
}
