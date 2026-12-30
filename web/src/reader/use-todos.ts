import { useCallback, useEffect, useRef, useState } from "react";
import type { TodoRecord, TodoState } from "@think/shared";
import { api, ApiError } from "../api/client";
import { useKept } from "../ui/kept";
import { onTodosChanged } from "./todos-changed";

export interface Todos {
  /** what is to be done, the newest first; null before it was read */
  open: TodoRecord[] | null;
  /** what was done or dropped, the last ended first; null before it was read */
  ended: TodoRecord[] | null;
  failed: boolean;
  /** reads them again (the ended only once they were asked for) */
  load(): void;
  /** which list is shown: the ended are read (and kept up) from the first time, and what could not be read is asked for again */
  show(ended: boolean): void;
  add(text: string): Promise<void>;
  /** the todo as it is now; ApiError "conflict" when it was changed elsewhere since (the lists have what is there) */
  change(todo: TodoRecord, change: { state?: TodoState; result?: string }): Promise<TodoRecord>;
}

/** what is there now, when a change was refused because it was changed elsewhere since */
export const conflictWith = (err: unknown): TodoRecord | undefined =>
  (err instanceof ApiError && err.code === "conflict" ? (err.body as { current?: TodoRecord } | null)?.current : undefined);

const newest = (a: TodoRecord, b: TodoRecord) => b.createdAt - a.createdAt;
const lastEnded = (a: TodoRecord, b: TodoRecord) => (b.endedAt ?? 0) - (a.endedAt ?? 0);

/** 待辦 as the inbox has it (docs/superpowers/specs/2026-12-30-review-todos-design.md): its lists and what changes them */
export function useTodos(): Todos {
  const [open, setOpen] = useKept<TodoRecord[] | null>("inbox.todos", null);
  const [ended, setEnded] = useKept<TodoRecord[] | null>("inbox.todosEnded", null);
  const [failed, setFailed] = useState(false);
  const wanted = useRef(false);
  /** goes up as a change leaves for the server and as it is answered: what was read across one is read again */
  const round = useRef(0);

  const load = useCallback(function read() {
    const from = round.current;
    Promise.all([api.todos(), wanted.current ? api.endedTodos() : null]).then(([o, e]) => {
      if (round.current !== from) return read();
      setOpen(o);
      if (e) setEnded(e);
      setFailed(false);
    }, (err) => {
      setFailed(true);
      // the session is over: what was kept from before is not shown
      if (err instanceof ApiError && err.status === 401) { setOpen(null); setEnded(null); }
    });
  }, [setOpen, setEnded]);
  useEffect(load, [load]);
  useEffect(() => onTodosChanged(() => { round.current++; load(); }), [load]);
  const failedNow = useRef(failed);
  failedNow.current = failed;
  const show = useCallback((which: boolean) => {
    const first = which && !wanted.current;
    if (first) wanted.current = true;
    if (first || failedNow.current) load();
  }, [load]);

  /** in the list it belongs to now, and out of the other */
  const place = (todo: TodoRecord) => {
    const put = (here: boolean, order: typeof newest) => (list: TodoRecord[] | null) => {
      if (!list) return list;
      const others = list.filter((t) => t.id !== todo.id);
      return here ? [...others, todo].sort(order) : others;
    };
    setOpen(put(todo.state === "open", newest));
    setEnded(put(todo.state !== "open", lastEnded));
  };
  async function send(ask: () => Promise<TodoRecord>): Promise<TodoRecord> {
    round.current++;
    // a list never read cannot take it in; a change whose answer was lost may be saved all the same
    let again = failed || !open;
    try {
      const todo = await ask();
      place(todo);
      return todo;
    } catch (err) {
      const now = conflictWith(err);
      if (now) place(now);
      else again = true;
      throw err;
    } finally {
      round.current++;
      if (again) load();
    }
  }
  return {
    open, ended, failed, load, show,
    add: async (text) => { await send(() => api.addTodo(text)); },
    change: (todo, change) => send(() => api.changeTodo(todo.id, { base: todo.version, ...change })),
  };
}
