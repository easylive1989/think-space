import type { TodoRepository } from "../domain/repositories";
import { changeTodo, newTodo, type Todo, type TodoChange } from "../domain/todo";
import type { UnitOfWork } from "./unit-of-work";

/** how many ended ones are listed (all of them are kept, and exported) */
export const ENDED_LISTED = 200;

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
}

export function createTodoService(deps: { uow: UnitOfWork; todos: TodoRepository; now: () => number; newId: () => string }): TodoService {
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
  };
}
