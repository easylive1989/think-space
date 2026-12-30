import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { TODO_TEXT_MAX, type ReviewTodoOffer } from "@think/shared";
import { api, ApiError } from "../api/client";
import { useMentionSummaries } from "../cards/mention-resolver";
import { t } from "../i18n";
import { todosChanged } from "../reader/todos-changed";
import { isImeKey } from "../ui/ime";

/** by day and the words offered: what they are now, and whether to take them */
export type TodoDrafts = Map<string, { text: string; on: boolean }>;

/**
 * At a review's end, the todos the AI offers (docs/superpowers/specs/2026-12-30-review-todos-design.md, Task 2): each
 * can be left out or reworded, and only 加入 puts them on the list. Left without an answer, they wait here. Not a form:
 * Enter in one of them adds nothing. Give it the offer's id as its key.
 */
export function ReviewTodos({ day, offer, drafts, onAnswered, onGone, onLeave }: {
  day: string;
  offer: ReviewTodoOffer;
  drafts: TodoDrafts;
  /** answered: how many were added */
  onAnswered(added: number): void;
  /** answered in another tab, or offered anew: to be read again */
  onGone(): void;
  onLeave(): void;
}) {
  const keyOf = (n: number) => `${day}\n${offer.items[n]!.text}`;
  const [rows, setRows] = useState(() => offer.items.map((i, n) => drafts.get(keyOf(n)) ?? { text: i.text, on: true }));
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const ids = useMemo(() => offer.items.flatMap((i) => i.sourceId ?? []), [offer]);
  const sources = useMentionSummaries(ids);
  // the button pressed goes with the offer: the focus goes on to what came of it
  const said = useRef<HTMLParagraphElement>(null);
  const pressed = useRef(false);
  useEffect(() => { if (offer.added !== undefined && pressed.current) said.current?.focus({ preventScroll: true }); }, [offer.added]);

  if (offer.added !== undefined) {
    return (
      <p ref={said} tabIndex={-1} className="ask-review-todos-said">
        {offer.added === 0 ? t("review.todosNone") : <>{t("review.todosAdded", { n: offer.added })} <Link href="/inbox/todos" onClick={onLeave}>{t("review.openTodos")}</Link></>}
      </p>
    );
  }
  const chosen = rows.flatMap((r, n) => (r.on ? [{ n, text: r.text }] : []));
  const set = (n: number, change: Partial<(typeof rows)[number]>) => {
    const row = { ...rows[n]!, ...change };
    drafts.set(keyOf(n), row);
    setRows((all) => all.map((r, i) => (i === n ? row : r)));
  };
  async function answer(todos: typeof chosen) {
    if (sending) return;
    setSending(true);
    setFailed(false);
    try {
      const { added } = await api.answerReviewTodos(day, { offer: offer.id, todos });
      pressed.current = true;
      if (added) todosChanged();
      onAnswered(added);
    } catch (err) {
      if (!(err instanceof ApiError && err.code === "offer_gone")) return setFailed(true);
      // (it may be this very answer, whose reply was lost: the list may have them)
      pressed.current = true;
      todosChanged();
      onGone();
    } finally {
      setSending(false);
    }
  }
  return (
    <section className="ask-review-note ask-review-todos" aria-label={t("review.todosTitle")}>
      <p className="ask-review-note-title">{t("review.todosTitle")}</p>
      <p className="muted">{t("review.todosHint")}</p>
      <ul>
        {rows.map((r, n) => {
          const id = offer.items[n]!.sourceId;
          const source = id ? sources.get(id) : undefined;
          return (
            <li key={n}>
              <label><input type="checkbox" checked={r.on} disabled={sending} aria-label={t("review.todoTake", { text: r.text })} onChange={(e) => set(n, { on: e.target.checked })} /></label>
              <div>
                {/* all of its words in sight before it is taken */}
                <textarea rows={1} value={r.text} maxLength={TODO_TEXT_MAX} disabled={sending} aria-label={t("review.todoText", { n: n + 1 })}
                  onChange={(e) => set(n, { text: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter" && !isImeKey(e)) e.preventDefault(); }} />
                {source?.status === "ok" && <p className="muted">{source.label}</p>}
              </div>
            </li>
          );
        })}
      </ul>
      {failed && <p className="error" role="alert">{t("todos.notSaved")}</p>}
      <div className="ask-review-note-actions">
        <button type="button" className="sm ghost" disabled={sending} onClick={() => void answer([])}>{t("review.todosNo")}</button>
        <button type="button" className="sm primary" disabled={sending || !chosen.length || chosen.some((c) => !c.text.trim())} onClick={() => void answer(chosen)}>
          {chosen.length ? t("review.todosAdd", { n: chosen.length }) : t("review.todosAddNone")}</button>
      </div>
    </section>
  );
}
