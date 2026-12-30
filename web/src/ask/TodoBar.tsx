import { useCallback, useEffect, useRef, useState } from "react";
import type { TodoRecord } from "@think/shared";
import { api } from "../api/client";
import { t } from "../i18n";
import { onTodosChanged, todosChanged } from "../reader/todos-changed";
import { conflictWith } from "../reader/use-todos";

/** the todo a conversation of 問 AI works on (null: none, or not read yet), read again as the dialog opens and as todos change */
export function useThreadTodo(threadId: string | null, open: boolean): [TodoRecord | null, (todo: TodoRecord) => void] {
  const [at, setAt] = useState<{ threadId: string; todo: TodoRecord | null } | null>(null);
  /** goes up with each read and each change: an answer to an earlier read is not taken */
  const round = useRef(0);
  useEffect(() => {
    if (!threadId || !open) return;
    const read = () => {
      const mine = ++round.current;
      api.todoOfThread(threadId).then((todo) => { if (round.current === mine) setAt({ threadId, todo }); }, () => {});
    };
    read();
    const stop = onTodosChanged(read);
    return () => { round.current++; stop(); };
  }, [threadId, open]);
  const put = useCallback((todo: TodoRecord) => { round.current++; if (threadId) setAt({ threadId, todo }); }, [threadId]);
  return [at && at.threadId === threadId ? at.todo : null, put];
}

/**
 * 和 AI 一起做 (docs/superpowers/specs/2026-12-30-review-todos-design.md, Task 4): the todo the conversation is on,
 * over it all the while, done with one press and back with another.
 */
export function TodoBar({ todo, onChanged, onProblem }: { todo: TodoRecord; onChanged(todo: TodoRecord): void; onProblem(problem: string | null): void }) {
  // (not `disabled` meanwhile: the button stays where the focus is as its word changes)
  const busy = useRef(false);
  const move = async () => {
    if (busy.current) return;
    busy.current = true;
    onProblem(null);
    try {
      onChanged(await api.changeTodo(todo.id, { base: todo.version, state: todo.state === "open" ? "done" : "open" }));
    } catch (err) {
      const now = conflictWith(err);
      if (now) onChanged(now);
      onProblem(now ? t("todos.conflict", { text: todo.text }) : t("todos.notSaved"));
    } finally {
      busy.current = false;
      todosChanged();
    }
  };
  return (
    <section className="ask-todo" data-state={todo.state} aria-label={t("ask.todoThread")}>
      <div>
        <p className="muted" role="status">{t(todo.state === "open" ? "ask.todoDoing" : todo.state === "done" ? "todos.done" : "todos.drop")}</p>
        <p id="ask-todo-text" className="ask-todo-text" title={todo.text}>{todo.text}</p>
      </div>
      <button type="button" aria-describedby="ask-todo-text" onClick={() => void move()}>{todo.state === "open" ? t("todos.done") : t("reader.undo")}</button>
    </section>
  );
}
