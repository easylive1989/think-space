import { useEffect, useRef, useState } from "react";
import type { ReviewAsk, TodoRecord, TodoState } from "@think/shared";
import { api } from "../api/client";
import { t } from "../i18n";
import { todosChanged } from "../reader/todos-changed";
import { conflictWith } from "../reader/use-todos";
import { TimeAgo } from "../ui/TimeAgo";
import { shortDay } from "./review";

/**
 * At a review's start, the one or two todos it asks about (docs/superpowers/specs/2026-12-30-review-todos-design.md,
 * Task 3): the owner says with a button whether each is done, still to do or dropped; what they type is only talk.
 * Said, it is a line in its place, and an ended one can come back.
 */
export function ReviewAsks({ day, asks, onAnswered }: {
  day: string;
  asks: readonly ReviewAsk[];
  /** the todo as it is now: `answered` by the owner here, or (false) only changed elsewhere since */
  onAnswered(todo: TodoRecord, answered: boolean): void;
}) {
  return <ul className="ask-review-asks">{asks.map((a) => <Ask key={a.todo.id} day={day} ask={a} onAnswered={onAnswered} />)}</ul>;
}

function Ask({ day, ask: { todo, answered }, onAnswered }: { day: string; ask: ReviewAsk; onAnswered(todo: TodoRecord, answered: boolean): void }) {
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // the button pressed goes with the card: the focus goes on to the line in its place
  const said = useRef<HTMLParagraphElement>(null);
  const pressed = useRef(false);
  const over = answered || todo.state !== "open";
  useEffect(() => {
    if (!over || !pressed.current) return;
    // once for a press: changed elsewhere later, it takes the focus from nothing
    pressed.current = false;
    said.current?.focus({ preventScroll: true });
  }, [over, todo]);

  async function say(state: TodoState) {
    if (sending) return;
    setSending(true);
    setProblem(null);
    try {
      const now = await api.answerReviewAsk(day, { todo: todo.id, base: todo.version, state });
      pressed.current = true;
      onAnswered(now, true);
      todosChanged();
    } catch (err) {
      const now = conflictWith(err);
      setProblem(now ? t("todos.conflict", { text: now.text }) : t("todos.notSaved"));
      if (now) { pressed.current = now.state !== "open"; onAnswered(now, false); todosChanged(); }
    } finally {
      setSending(false);
    }
  }
  const button = (state: TodoState, words: string, look = "") => (
    <button type="button" className={`sm ${look}`.trim()} disabled={sending} aria-describedby={`ask-${todo.id}`} onClick={() => void say(state)}>{words}</button>
  );
  return (
    <li className={over ? undefined : "ask-review-note"}>
      {over ? (
        <p ref={said} tabIndex={-1} className="ask-review-todos-said">
          {t(todo.state === "done" ? "todos.saidDone" : todo.state === "dropped" ? "todos.saidDropped" : "review.askStill", { text: todo.text })}
          {todo.state !== "open" && <>{" "}<button type="button" className="link" disabled={sending} onClick={() => void say("open")}>{t("reader.undo")}</button></>}
        </p>
      ) : (
        <>
          <p id={`ask-${todo.id}`} className="ask-review-note-title">{todo.text}</p>
          <p className="muted">{todo.day && `${t("review.name", { day: shortDay(todo.day) })} · `}<TimeAgo at={todo.createdAt} suffix={t("todos.addedSuffix")} /></p>
          <div className="ask-review-note-actions">
            {button("dropped", t("todos.drop"), "ghost")}
            {button("open", t("review.askStillDo"))}
            {button("done", t("todos.done"), "primary")}
          </div>
        </>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
    </li>
  );
}
