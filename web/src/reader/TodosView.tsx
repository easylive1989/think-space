import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { TODO_TEXT_MAX, type TodoRecord, type TodoState } from "@think/shared";
import { ApiError } from "../api/client";
import { t } from "../i18n";
import { InfoTip } from "../ui/InfoTip";
import { Loading } from "../ui/Loading";
import { leaving } from "../ui/leaving";
import { MakeRoom } from "../ui/MakeRoom";
import { useSlidingMark } from "../ui/sliding-mark";
import { TimeAgo } from "../ui/TimeAgo";
import { TreeIcon } from "./icons";
import { day } from "./inbox-entry";
import type { Todos } from "./use-todos";

export const todosHref = (ended = false) => `/inbox/todos${ended ? "?show=ended" : ""}`;
/** how long what was just done or dropped can be undone from its word */
const UNDO_MS = 6000;

const failure = (err: unknown, todo?: TodoRecord) =>
  todo && err instanceof ApiError && err.code === "conflict" ? t("todos.conflict", { text: todo.text }) : t("todos.notSaved");

/**
 * 待辦 (/inbox/todos): what the owner wants to do, a sentence each, added here; done or dropped with one press and back
 * with another. 已結束 (?show=ended) has what was, with a sentence on what came of it when the owner writes one.
 */
export function TodosView({ todos, ended, side }: {
  todos: Todos;
  /** 已結束 in place of what is to be done */
  ended: boolean;
  /** the side column over the page (a phone): whether it is open, and the button that opens it */
  side?: { open: boolean; toggle(): void };
}) {
  const [text, setText] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  /** the word after one is done or dropped, with 復原 for a few seconds */
  const [undo, setUndo] = useState<TodoRecord | null>(null);
  /** the done one whose result is being written */
  const [writing, setWriting] = useState<{ id: string; text: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const views = useRef<HTMLElement>(null);
  useSlidingMark(views, '[aria-current="page"]', "::after");

  const { wantEnded } = todos;
  useEffect(() => { if (ended) wantEnded(); }, [ended, wantEnded]);
  // a word about one list does not follow to the other
  useEffect(() => { setError(null); setWriting(null); }, [ended]);
  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [undo]);

  const list = ended ? todos.ended : todos.open;
  // the button pressed goes with its card: the focus goes on to the next card, or the heading
  const focusNext = useRef<{ gone: string; to: string | undefined } | null>(null);
  useEffect(() => {
    const f = focusNext.current;
    if (!f || !list || list.some((x) => x.id === f.gone)) return;
    focusNext.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const next = [...document.querySelectorAll<HTMLElement>(".todo-list > li")].find((li) => li.dataset.id === f.to);
    (next?.querySelector<HTMLElement>("button") ?? heading.current)?.focus({ preventScroll: true });
  }, [list]);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!text.trim() || adding) return;
    setAdding(true);
    setError(null);
    try {
      await todos.add(text);
      setText("");
    } catch (err) {
      setError(failure(err));
    } finally {
      setAdding(false);
    }
  }

  /** false when it was not saved (said above the list) */
  async function change(todo: TodoRecord, how: { state?: TodoState; result?: string }): Promise<TodoRecord | null> {
    if (busy.has(todo.id)) return null;
    setBusy((b) => new Set(b).add(todo.id));
    setError(null);
    try {
      return await todos.change(todo, how);
    } catch (err) {
      setError(failure(err, todo));
      return null;
    } finally {
      setBusy((b) => { const next = new Set(b); next.delete(todo.id); return next; });
    }
  }
  async function move(todo: TodoRecord, state: TodoState) {
    const at = list?.findIndex((x) => x.id === todo.id) ?? -1;
    focusNext.current = { gone: todo.id, to: (list?.[at + 1] ?? list?.[at - 1])?.id };
    setUndo(null);
    const now = await change(todo, { state });
    if (!now) focusNext.current = null;
    else if (state !== "open") setUndo(now);
  }
  async function saveResult(e: FormEvent, todo: TodoRecord) {
    e.preventDefault();
    if (writing && await change(todo, { result: writing.text })) setWriting(null);
  }

  const button = (todo: TodoRecord, state: TodoState, words: string) => (
    <button type="button" disabled={busy.has(todo.id)} aria-describedby={`todo-${todo.id}`} onClick={() => void move(todo, state)}>{words}</button>
  );
  const card = (todo: TodoRecord) => (
    <li key={todo.id} className="inbox-item" data-id={todo.id} data-state={todo.state}>
      <div className="inbox-entry">
        <p id={`todo-${todo.id}`} className="todo-text">{todo.text}</p>
        <div className="inbox-meta muted">
          {todo.state === "open" ? <TimeAgo at={todo.createdAt} suffix={t("todos.addedSuffix")} />
            : t(todo.state === "done" ? "todos.doneAt" : "todos.droppedAt", { at: day.format(todo.endedAt ?? todo.updatedAt) })}
        </div>
        {todo.state === "done" && (writing?.id === todo.id ? (
          <form className="todo-form todo-result-form" onSubmit={(e) => void saveResult(e, todo)}>
            <input autoFocus value={writing.text} maxLength={TODO_TEXT_MAX} aria-label={t("todos.resultLabel")} placeholder={t("todos.resultPlaceholder")}
              onChange={(e) => setWriting({ id: todo.id, text: e.target.value })} />
            <button type="submit" disabled={busy.has(todo.id)}>{t("ui.save")}</button>
            <button type="button" className="ghost" onClick={() => setWriting(null)}>{t("ui.cancel")}</button>
          </form>
        ) : todo.result && <p className="todo-result">{todo.result}</p>)}
      </div>
      <div className="inbox-actions">
        {todo.state === "open" ? (
          <>
            {button(todo, "done", t("todos.done"))}
            {button(todo, "dropped", t("todos.drop"))}
          </>
        ) : (
          <>
            {button(todo, "open", t("reader.undo"))}
            {todo.state === "done" && writing?.id !== todo.id && (
              <button type="button" aria-describedby={`todo-${todo.id}`} onClick={() => setWriting({ id: todo.id, text: todo.result ?? "" })}>
                {todo.result ? t("todos.changeResult") : t("todos.addResult")}</button>
            )}
          </>
        )}
      </div>
    </li>
  );

  return (
    <div className="inbox">
      <div className="inbox-head">
        {side && (
          <button type="button" className="layout-toggle inbox-side-open" aria-label={t("reader.showFeeds")} title={t("reader.showFeeds")}
            aria-expanded={side.open} onClick={side.toggle}><TreeIcon /></button>
        )}
        <h1 ref={heading} tabIndex={-1}>{t("todos.title")}</h1>
        {!ended && !!todos.open?.length && <span className="inbox-head-count muted">{t("todos.n", { n: todos.open.length })}</span>}
        <InfoTip label={t("todos.info")}>{t("todos.infoText")}</InfoTip>
      </div>
      <nav ref={views} className="tabs inbox-views" aria-label={t("todos.views")}>
        {([[false, t("todos.open")], [true, t("todos.ended")]] as const).map(([v, label]) => (
          <Link key={label} href={todosHref(v)} aria-current={ended === v ? "page" : undefined}>{label}</Link>
        ))}
      </nav>
      {!ended && (
        <form className="todo-form todo-add" onSubmit={(e) => void add(e)}>
          <input value={text} maxLength={TODO_TEXT_MAX} aria-label={t("todos.addLabel")} placeholder={t("todos.addPlaceholder")} onChange={(e) => setText(e.target.value)} />
          <button type="submit" disabled={!text.trim() || adding}>{t("todos.add")}</button>
        </form>
      )}
      {error && <p className="notice danger todo-error" role="alert">{error}</p>}
      {undo && (
        <p ref={leaving} className="toast" role="status">
          {t(undo.state === "done" ? "todos.saidDone" : "todos.saidDropped", { text: undo.text })}{" "}
          <button type="button" className="link" onClick={() => void move(undo, "open")}>{t("reader.undo")}</button>
        </p>
      )}
      {todos.failed && <p className="error">{t("todos.loadFailed")}</p>}
      {!list && !todos.failed && <Loading size="sm" />}
      {list?.length === 0 && (ended
        ? <p className="muted">{t("todos.noEnded")}</p>
        : <div className="empty-state"><p>{t("todos.empty")}</p><p className="hint">{t("todos.emptyHint")}</p></div>)}
      {!!list?.length && <ul className="inbox-list todo-list">{list.map(card)}</ul>}
      <MakeRoom key={String(ended)} items=".todo-list > li" of={(list ?? []).map((x) => x.id).join()} />
    </div>
  );
}
