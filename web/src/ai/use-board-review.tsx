import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { BoardPlace, BoardProposalView } from "@think/shared";
import { ApiError } from "../api/client";
import { reopened, reviewSteps, type ReviewStep } from "../diagram/board-review";
import { t } from "../i18n";
import { CHANGE_SIGNS, CHANGE_WORDS, changeWords } from "./board-change-words";
import type { useAgent } from "./use-agent";

/**
 * A board's proposal looked at on the board itself (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 4
 * and 5): which proposal, which of its changes is looked at, what the owner leaves out, and the bar over the board
 * that steps through them and decides. How the board draws it is the page's.
 */

/** a proposal heard of this soon after a message here ended is that message's: looked at at once */
const JUST_ENDED_MS = 10_000;

export interface BoardReviewOptions {
  /** what is being typed ends and is saved (as before a message); words when it could not be */
  before(): Promise<string | null> | undefined;
  /** the page is being left */
  left(): boolean;
  showNotice(text: string): void;
  /** the change looked at now: brought into view */
  show(step: ReviewStep): void;
  /** within it nothing is cut from or pasted into the board behind what is drawn */
  pageEl: RefObject<HTMLElement | null>;
  /** the board's elements as they are: what a mind map's nodes the proposal does not touch hang from */
  board?(): readonly BoardPlace[];
  /** single changes can be left out (not on a free board yet) */
  canDecline: boolean;
}

export function useBoardReview(agent: ReturnType<typeof useAgent>, opts: BoardReviewOptions) {
  const o = useRef(opts);
  o.current = opts;
  const [review, setReview] = useState<{ proposal: BoardProposalView; declined: string[]; at: number } | null>(null);
  const [deciding, setDeciding] = useState(false);
  const waitingId = agent.waiting?.proposal.id;
  const nowWaiting = useRef(waitingId);
  nowWaiting.current = agent.running ? undefined : waitingId;
  const open = async (settle = true) => {
    const id = waitingId;
    if (!id) return;
    // what is being typed ends and is saved first (as before a message): nothing is edited while it is looked at
    const notReady = settle ? await o.current.before() : null;
    if (notReady) { o.current.showNotice(notReady); return; }
    const proposal = await agent.proposedBoard(id).catch(() => null);
    // (decided, taken further or run on again meanwhile: not looked at)
    if (proposal?.status !== "pending" || o.current.left() || nowWaiting.current !== id) return;
    if (reviewSteps(proposal, []).length) setReview({ proposal, declined: [], at: 0 });
  };
  const opener = useRef(open);
  opener.current = open;
  // one a message here ended with is looked at at once; one decided, taken further or run on again is not looked at any more
  const ran = useRef(false);
  const endedAt = useRef(0);
  useEffect(() => {
    if (agent.running) { ran.current = true; setReview(null); return; }
    // (what it proposed is heard of a moment after it ended)
    if (ran.current) { ran.current = false; endedAt.current = Date.now(); }
    if (!waitingId) { setReview(null); return; }
    setReview((r) => (r && r.proposal.id !== waitingId ? null : r));
    if (Date.now() - endedAt.current < JUST_ENDED_MS) { endedAt.current = 0; void opener.current(false); }
  }, [agent.running, waitingId]);
  const steps = review ? reviewSteps(review.proposal, review.declined, opts.board?.()) : [];
  const at = review ? Math.min(review.at, steps.length - 1) : 0;
  const step = review ? steps[at] : undefined;
  const stepRef = useRef(step);
  stepRef.current = step;
  const stepId = step?.id;
  useEffect(() => {
    if (!stepId) return;
    // (once the board as proposed is drawn: what is new has no place before that)
    const timer = window.setTimeout(() => { if (stepRef.current) o.current.show(stepRef.current); }, 120);
    return () => window.clearTimeout(timer);
  }, [stepId]);
  // while it is looked at what is drawn is not the board: nothing is cut from or pasted into the board behind it
  // (a field's own clipboard, the panel's, is left alone), and Esc leaves it for later
  const reviewing = !!review;
  useEffect(() => {
    if (!reviewing) return;
    const typing = (el: Element | null) => !!el?.closest("input, textarea, [contenteditable]");
    const onClip = (e: ClipboardEvent) => {
      const el = document.activeElement;
      if (o.current.pageEl.current?.contains(el) && !typing(el)) e.stopImmediatePropagation();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !typing(e.target as Element) && !document.querySelector("dialog[open], [role=menu]")) setReview(null);
    };
    for (const type of ["copy", "cut", "paste"] as const) window.addEventListener(type, onClip, true);
    window.addEventListener("keydown", onKey);
    return () => {
      for (const type of ["copy", "cut", "paste"] as const) window.removeEventListener(type, onClip, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [reviewing]);
  const move = (by: number) => setReview((r) => r && { ...r, at: (Math.min(r.at, steps.length - 1) + by + steps.length) % steps.length });
  const decline = () => setReview((r) => (r && step ? {
    ...r, declined: step.declined ? reopened(r.proposal, r.declined, step.id, o.current.board?.()) : [...r.declined, step.id],
  } : r));
  const left = steps.filter((s) => !s.declined).length;
  const decide = async (all: "apply" | "reject") => {
    if (!review) return;
    setDeciding(true);
    try {
      if (all === "reject" || !left) await agent.reject(review.proposal.id);
      else {
        const pick = review.declined.length ? { only: { declined: review.declined }, seen: review.proposal.updatedAt } : undefined;
        const notReady = await agent.apply(review.proposal.id, () => o.current.before() ?? Promise.resolve(null), pick);
        if (notReady) { o.current.showNotice(notReady); return; }
      }
      setReview(null);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      setReview(null);
      if (code !== "proposal_closed") o.current.showNotice(code === "changed_since" ? t("diagram.proposalNotApplied") : code === "proposal_changed" ? t("reader.proposalChanged") : t("ai.failed"));
    } finally {
      setDeciding(false);
    }
  };

  /** the bar over the board: the change looked at, the way to the others, and what is done with them all */
  const bar = (className: string, children?: ReactNode) => review && step && (
    <div className={`diagram-review${className}`} role="region" aria-label={t("ai.proposal")}>
      {children}
      <strong>{t("reader.aiProposes", { who: agent.waiting?.source ?? t("proposals.ai"), n: steps.length })}</strong>
      <span className="diagram-review-step">
        <button type="button" className="icon-only sm" aria-label={t("ai.prevPlace")} title={t("ai.prevPlace")} onClick={() => move(-1)}>↑</button>
        <button type="button" className="icon-only sm" aria-label={t("ai.nextPlace")} title={t("ai.nextPlace")} onClick={() => move(1)}>↓</button>
        <span className={`diagram-review-at is-${step.change}${step.declined ? " is-declined" : ""}`} aria-live="polite">
          {t("diagram.reviewAt", { i: at + 1, n: steps.length })}
          <span className="diagram-review-sign" aria-hidden="true">{CHANGE_SIGNS[step.change]}</span>
          {CHANGE_WORDS[step.change]} <span className="diagram-review-words">{changeWords(step)}</span>
          {step.declined && <span className="muted">{t("diagram.reviewDeclined")}</span>}
        </span>
        {opts.canDecline && <button type="button" className="sm" disabled={deciding} onClick={decline}>{step.declined ? t("diagram.unreject") : t("diagram.rejectThis")}</button>}
      </span>
      <span className="diagram-review-all">
        <button type="button" className="sm" onClick={() => setReview(null)}>{t("ai.later")}</button>
        <button type="button" className="sm" disabled={deciding} onClick={() => void decide("reject")}>{t("ai.rejectAll")}</button>
        <button type="button" className="sm primary" disabled={deciding || !left} onClick={() => void decide("apply")}>
          {left < steps.length ? t("ai.applyRest", { n: left }) : t("ai.applyAll")}
        </button>
      </span>
    </div>
  );

  return {
    /** the proposal looked at, null when none is */
    proposal: review?.proposal ?? null,
    steps, step, open, bar,
    /** the change looked at is this one of `steps` */
    pick: (i: number) => setReview((r) => r && { ...r, at: i }),
  };
}
