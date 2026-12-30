import type { TodoRecord, TodoState } from "@think/shared";
import { DomainError } from "./errors";

/**
 * The Todo aggregate (docs/superpowers/specs/2026-12-30-review-todos-design.md): one thing the owner wants to do, in a
 * sentence. It is done or dropped by the owner, and can come back; nothing removes it. Every change names its version.
 */
export type Todo = TodoRecord;

/** its words on one line */
export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** `from`: the day whose review it was taken from, and what it was about */
export const newTodo = (id: string, text: string, now: number, from: Pick<Todo, "day" | "sourceId"> = {}): Todo =>
  ({ id, text: oneLine(text), state: "open", ...from, version: 1, createdAt: now, updatedAt: now });

export interface TodoChange {
  state?: TodoState | undefined;
  /** what came of it, once it is done; empty: none */
  result?: string | undefined;
}

/**
 * The todo changed. What was written of it stays as it comes back or is dropped (not shown then), so that done again it
 * is there still. DomainError("invalid_change"): a result for one not done.
 */
export function changeTodo(todo: Todo, change: TodoChange, now: number): Todo {
  const state = change.state ?? todo.state;
  if (change.result !== undefined && state !== "done") throw new DomainError("invalid_change");
  const { endedAt: ended, result: before, ...rest } = todo;
  const result = change.result === undefined ? before : oneLine(change.result);
  const endedAt = state === "open" ? undefined : state === todo.state ? ended : now;
  return {
    ...rest, state, ...(result ? { result } : {}), ...(endedAt === undefined ? {} : { endedAt }),
    version: todo.version + 1, updatedAt: now,
  };
}
