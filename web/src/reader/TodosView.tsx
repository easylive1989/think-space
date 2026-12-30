import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { TODO_TEXT_MAX, type TodoRecord, type TodoState } from "@think/shared";
import { api } from "../api/client";
import { useMentionSummaries } from "../cards/mention-resolver";
import { t } from "../i18n";
import { summaryTarget, targetHref } from "../search/SearchResults";
import { openAsk, openReview, openTodo } from "../shell/ask-launch";
import { shortDay } from "../shell/review-day";
import { InfoTip } from "../ui/InfoTip";
import { Loading } from "../ui/Loading";
import { leaving } from "../ui/leaving";
import { MakeRoom } from "../ui/MakeRoom";
import { useSlidingMark } from "../ui/sliding-mark";
import { TimeAgo } from "../ui/TimeAgo";
import { TreeIcon } from "./icons";
import { day } from "./inbox-entry";
import { conflictWith, type Todos } from "./use-todos";

export const todosHref = (ended = false) => `/inbox/todos${ended ? "?show=ended" : ""}`;
/** how long what was just done or dropped can be undone from its word */
const UNDO_MS = 6000;

/** a result being written: from which version, and what was there then (another one written elsewhere meanwhile is shown) */
interface Writing { id: string; text: string; version: number; seen: string | undefined }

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
  const [writing, setWriting] = useState<Writing | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const views = useRef<HTMLElement>(null);
  useSlidingMark(views, '[aria-current="page"]', "::after");

  const { show } = todos;
  useEffect(() => show(ended), [ended, show]);
  // a word about one list does not follow to the other
  useEffect(() => { setError(null); setWriting(null); }, [ended]);
  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [undo]);

  const list = ended ? todos.ended : todos.open;
  /** what the ones from a review were about, and the notes that came of working on them, by id */
  const sourceIds = useMemo(() => [...new Set((list ?? []).flatMap((x) => [...(x.sourceId ? [x.sourceId] : []), ...(x.noteIds ?? [])]))], [list]);
  const sources = useMentionSummaries(sourceIds);
  // the button pressed goes with its card (or the notice): once the list has changed, the focus goes on to `to`, or the heading
  const focusNext = useRef<{ once(list: TodoRecord[]): boolean; to: string | undefined } | null>(null);
  const cardOf = (id: string | undefined) => [...document.querySelectorAll<HTMLElement>(".todo-list > li")].find((li) => li.dataset.id === id);
  const nothingFocused = () => !document.activeElement || document.activeElement === document.body;
  useEffect(() => {
    const f = focusNext.current;
    if (!f || !list || !f.once(list)) return;
    focusNext.current = null;
    if (nothingFocused()) (cardOf(f.to)?.querySelector<HTMLElement>("button") ?? heading.current)?.focus({ preventScroll: true });
  }, [list]);
  // the result's field closed: back to the button that opened it
  const wrote = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!writing && wrote.current && nothingFocused()) (cardOf(wrote.current)?.querySelector<HTMLElement>(".todo-write") ?? heading.current)?.focus({ preventScroll: true });
    wrote.current = writing?.id;
  }, [writing]);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!text.trim() || adding) return;
    setAdding(true);
    setError(null);
    try {
      await todos.add(text);
      // what was typed meanwhile is the next one's
      setText((now) => (now === text ? "" : now));
    } catch {
      setError(t("todos.notSaved"));
    } finally {
      setAdding(false);
    }
  }

  /** the todo as it is now, `saved` or not (what went wrong is said above the list); null when nothing is known of it */
  async function change(todo: TodoRecord, how: { state?: TodoState; result?: string }): Promise<{ now: TodoRecord; saved: boolean } | null> {
    if (busy.has(todo.id)) return null;
    setBusy((b) => new Set(b).add(todo.id));
    setError(null);
    try {
      return { now: await todos.change(todo, how), saved: true };
    } catch (err) {
      const now = conflictWith(err);
      setError(now ? t("todos.conflict", { text: todo.text }) : t("todos.notSaved"));
      return now ? { now, saved: false } : null;
    } finally {
      setBusy((b) => { const next = new Set(b); next.delete(todo.id); return next; });
    }
  }
  async function move(todo: TodoRecord, state: TodoState) {
    const at = list?.findIndex((x) => x.id === todo.id) ?? -1;
    // from the notice it comes back to the list; from its card it leaves
    focusNext.current = at < 0 ? { once: (l) => l.some((x) => x.id === todo.id), to: todo.id }
      : { once: (l) => !l.some((x) => x.id === todo.id), to: (list?.[at + 1] ?? list?.[at - 1])?.id };
    setUndo(null);
    const done = await change(todo, { state });
    if (!done) focusNext.current = null;
    else if (done.saved && state !== "open") setUndo(done.now);
  }
  async function saveResult(e: FormEvent, todo: TodoRecord) {
    e.preventDefault();
    if (!writing) return;
    const { id, text: result, version } = writing;
    // the version it was opened at: one written elsewhere meanwhile is not written over unseen
    const done = await change({ ...todo, version }, { result });
    if (!done) return;
    const { now, saved } = done;
    if (saved) setWriting((w) => (w?.id === id && w.text === result ? null : w?.id === id ? { ...w, version: now.version, seen: now.result } : w));
    else if (now.state === "done") setWriting((w) => (w?.id === id ? { ...w, version: now.version } : w));
    else {
      // no longer done: its field is gone, so what was written is said
      setWriting((w) => (w?.id === id ? null : w));
      setError(t("todos.conflictDraft", { text: todo.text, result }));
    }
  }

  const button = (todo: TodoRecord, state: TodoState, words: string) => (
    <button type="button" disabled={busy.has(todo.id)} aria-describedby={`todo-${todo.id}`} onClick={() => void move(todo, state)}>{words}</button>
  );
  /** what it was about and the notes on it, while they are there */
  const named = (todo: TodoRecord) => [...new Set([...(todo.sourceId ? [todo.sourceId] : []), ...(todo.noteIds ?? [])])].flatMap((id) => {
    const s = sources.get(id);
    return s?.status === "ok" ? [s] : [];
  });
  /** 和 AI 一起做: a new conversation of 問 AI on it, or the one it has */
  const work = async (todo: TodoRecord) => {
    if (todo.threadId) return openAsk(todo.threadId);
    let about = named(todo);
    const ids = [...new Set([...(todo.sourceId ? [todo.sourceId] : []), ...(todo.noteIds ?? [])])];
    // (what it is about was not read yet: it is, before the message is written with it)
    if (ids.some((id) => !sources.get(id))) about = (await api.lookup(ids).catch(() => [])).flatMap((s) => (s.status === "ok" ? [s] : []));
    openTodo({ id: todo.id, text: todo.text, named: about.map((s) => ({ id: s.id, label: s.label })) });
  };
  /** the review it was taken from, to open, and what it was about */
  const from = (todo: TodoRecord) => {
    const about = named(todo);
    if (!todo.day && !about.length) return null;
    return (
      <div className="todo-from muted">
        {todo.day && <button type="button" className="link" aria-describedby={`todo-${todo.id}`} onClick={() => openReview(todo.day!, true)}>{t("review.name", { day: shortDay(todo.day) })}</button>}
        {about.map((s) => <Link key={s.id} href={targetHref(summaryTarget(s))}>{s.label}</Link>)}
      </div>
    );
  };
  const card = (todo: TodoRecord) => (
    <li key={todo.id} className="inbox-item" data-id={todo.id} data-state={todo.state}>
      <div className="inbox-entry">
        <p id={`todo-${todo.id}`} className="todo-text">{todo.text}</p>
        <div className="inbox-meta muted">
          {todo.state === "open" ? <><TimeAgo at={todo.createdAt} suffix={t("todos.addedSuffix")} />{todo.threadId && <span>{t("todos.halfway")}</span>}</>
            : t(todo.state === "done" ? "todos.doneAt" : "todos.droppedAt", { at: day.format(todo.endedAt ?? todo.updatedAt) })}
        </div>
        {from(todo)}
        {todo.state === "done" && todo.result && (writing?.id !== todo.id || todo.result !== writing.seen) && <p className="todo-result">{todo.result}</p>}
        {todo.state === "done" && writing?.id === todo.id && (
          <form className="todo-form todo-result-form" onSubmit={(e) => void saveResult(e, todo)}>
            <input autoFocus value={writing.text} maxLength={TODO_TEXT_MAX} aria-label={t("todos.resultLabel")} placeholder={t("todos.resultPlaceholder")}
              onChange={(e) => setWriting({ ...writing, text: e.target.value })} />
            <button type="submit" disabled={busy.has(todo.id)}>{t("ui.save")}</button>
            <button type="button" className="ghost" onClick={() => setWriting(null)}>{t("ui.cancel")}</button>
          </form>
        )}
      </div>
      <div className="inbox-actions">
        {todo.state === "open" ? (
          <>
            <button type="button" aria-describedby={`todo-${todo.id}`} onClick={() => void work(todo)}>{t(todo.threadId ? "todos.goOn" : "todos.work")}</button>
            {button(todo, "done", t("todos.done"))}
            {button(todo, "dropped", t("todos.drop"))}
          </>
        ) : (
          <>
            {button(todo, "open", t("reader.undo"))}
            {todo.state === "done" && writing?.id !== todo.id && (
              <button type="button" className="todo-write" aria-describedby={`todo-${todo.id}`}
                onClick={() => setWriting({ id: todo.id, text: todo.result ?? "", version: todo.version, seen: todo.result })}>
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
