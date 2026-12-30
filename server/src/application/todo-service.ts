import type { TodoRepository } from "../domain/repositories";
import { changeTodo, newTodo, type Todo, type TodoChange } from "../domain/todo";
import type { UnitOfWork } from "./unit-of-work";

/** how many ended ones are listed (all of them are kept, and exported) */
export const ENDED_LISTED = 200;
/** notes a todo has at most, the newest */
const NOTES_MAX = 50;

/** Use cases on 待辦: the owner's alone (the HTTP layer checks who is asking). */
export interface TodoService {
  /** what is to be done, the newest first */
  open(): Todo[];
  /** what was done or dropped, the last ended first */
  ended(): Todo[];
  add(text: string): Todo;
  /**
   * changes the version `base`: `ok: false` with what is there when it was changed since (nothing is written), undefined
   * for a missing one, DomainError("invalid_change") for a result where there is none to have
   */
  change(id: string, base: number, change: TodoChange): { ok: boolean; todo: Todo } | undefined;
  /** the one worked on in this conversation of 問 AI (和 AI 一起做) */
  ofThread(threadId: string): Todo | undefined;
  /** the conversations todos are worked on in, with what each todo says */
  threads(): Map<string, string>;
  /** the todo a new conversation is to work on; undefined for a missing one, and for one that has ended */
  toWorkOn(id: string): Todo | undefined;
  /** it is worked on in this conversation from now on (in place of the one before) */
  workOn(id: string, threadId: string): void;
  /** a note that came of it, an article of 文件; undefined when either is not there */
  attachNote(id: string, articleId: string): Todo | undefined;
}

export function createTodoService(deps: { uow: UnitOfWork; todos: TodoRepository; now: () => number; newId: () => string; isArticle: (id: string) => boolean }): TodoService {
  const { uow, todos } = deps;
  return {
    open: () => todos.open(),
    ended: () => todos.ended(ENDED_LISTED),

    add(text) {
      const todo = newTodo(deps.newId(), text, deps.now());
      uow.run(() => todos.add(todo));
      return todo;
    },

    change(id, base, change) {
      const now = deps.now();
      return uow.run(() => {
        const current = todos.get(id);
        if (!current) return undefined;
        if (current.version !== base) return { ok: false, todo: current };
        const todo = changeTodo(current, change, now);
        todos.save(todo);
        return { ok: true, todo };
      });
    },

    ofThread: (threadId) => todos.ofThread(threadId),
    threads: () => new Map(todos.threads().map((x) => [x.threadId, x.text])),
    toWorkOn(id) {
      const todo = todos.get(id);
      return todo?.state === "open" ? todo : undefined;
    },
    workOn(id, threadId) { uow.run(() => todos.setThread(id, threadId)); },

    attachNote(id, articleId) {
      return uow.run(() => {
        const todo = todos.get(id);
        if (!todo || !deps.isArticle(articleId)) return undefined;
        const had = todo.noteIds ?? [];
        if (!had.includes(articleId)) todos.setNotes(id, [...had, articleId].slice(-NOTES_MAX));
        return todos.get(id);
      });
    },
  };
}
