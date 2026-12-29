import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ArticleProposal } from "@think/shared";
import { mentionIds, renderMarkdown } from "../cards/markdown";
import { summaryView } from "../cards/mention-view";
import { mentionResolver, useMentionSummaries } from "../cards/mention-resolver";
import { t } from "../i18n";
import { mediaIn, previewHtml } from "../reader/ai/ai-text";
import { changedWords, reviewOf, undecided, type Decision, type Decisions, type ReviewPlace } from "./proposal-review";
import { rangesOf } from "./diff-ranges";

const KIND_NAME = { add: "ai.placeAdded", del: "ai.placeRemoved", chg: "ai.placeChanged" } as const;
const DEL_LAYER = "think-diff-del";
const INS_LAYER = "think-diff-ins";

/**
 * What AI 生成 proposes for an article, drawn in the article itself (docs/superpowers/specs/2026-12-02-ai-proposals-design.md,
 * Task 2): what it would take out is struck through (−), what it would put in is marked (+), and the owner says yes or
 * no to each place. Nothing is written from here: the page does that once every place is decided.
 */
export default function ProposalReview({ proposal, decisions, busy, stale, who, onDecide, onRest, onLater }: {
  /** who proposed it when not the site's AI 生成 (the Claude connector, the CLI) */
  who?: string | undefined;
  proposal: ArticleProposal; decisions: Decisions;
  /** being written, or a message runs: nothing is decided meanwhile */
  busy: boolean;
  /** the article was changed after it was proposed: it can only be looked at */
  stale: boolean;
  onDecide(key: string, decision: Decision | null): void;
  /** the same to every place still open */
  onRest(decision: Decision): void;
  onLater(): void;
}) {
  const review = useMemo(() => reviewOf(proposal.before, proposal.after), [proposal]);
  const { places } = review;
  const left = undecided(places, decisions);
  const ids = useMemo(() => mentionIds(`${proposal.before.body}\n\n${proposal.after.body}`), [proposal]);
  const summaries = useMentionSummaries(ids, mentionResolver);
  const html = useMemo(() => {
    const view = summaryView(summaries, "");
    const made = new Map<string, string>();
    // what is only proposed loads nothing the article does not show already: an image from elsewhere is seen as it is written
    const known = mediaIn(renderMarkdown(proposal.before.body, view));
    const shown = (md: string) => previewHtml(renderMarkdown(md, view), known, (alt, src) => `![${alt}](${src})`);
    return (md: string) => made.get(md) ?? (made.set(md, shown(md)), made.get(md)!);
  }, [summaries, proposal]);
  const root = useRef<HTMLElement>(null);
  const [said, setSaid] = useState("");
  /** the place the owner is at: the one stepped to or decided on last */
  const current = useRef<string | null>(null);

  // the words that changed inside a changed place, drawn stronger where the browser can (CSS Custom Highlight API)
  useLayoutEffect(() => {
    const registry = typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight === "function" ? CSS.highlights : null;
    if (!registry || !root.current) return;
    const del = new Highlight();
    const ins = new Highlight();
    for (const place of root.current.querySelectorAll("[data-place]")) {
      const was = place.querySelector(".proposal-old");
      const now = place.querySelector(".proposal-new");
      if (!was || !now) continue;
      const words = changedWords(was.textContent ?? "", now.textContent ?? "");
      for (const r of rangesOf(was, words.removed)) del.add(r);
      for (const r of rangesOf(now, words.added)) ins.add(r);
    }
    registry.set(DEL_LAYER, del);
    registry.set(INS_LAYER, ins);
    return () => { registry.delete(DEL_LAYER); registry.delete(INS_LAYER); };
  }, [review, html, decisions]);

  const number = (place: ReviewPlace) => places.indexOf(place) + 1;
  const go = (by: 1 | -1) => {
    const all = [...(root.current?.querySelectorAll<HTMLElement>("[data-place]") ?? [])];
    const open = all.filter((el) => !el.dataset.decided);
    const list = open.length ? open : all;
    if (!list.length) return;
    // from the place gone to last (the buttons that step are outside every place); none yet: the first, or the last
    const at = list.findIndex((el) => el.dataset.place === current.current);
    const next = list[at < 0 ? (by > 0 ? 0 : list.length - 1) : (at + by + list.length) % list.length]!;
    current.current = next.dataset.place ?? null;
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const decide = (place: ReviewPlace, decision: Decision | null) => {
    const n = number(place);
    current.current = place.key;
    setSaid(decision === "yes" ? t("ai.saidAccepted", { n }) : decision === "no" ? t("ai.saidRejected", { n }) : t("ai.saidReopened", { n }));
    onDecide(place.key, decision);
    // the buttons pressed are gone with the decision: the place keeps the focus
    root.current?.querySelector<HTMLElement>(`[data-place="${place.key}"]`)?.focus({ preventScroll: true });
  };
  // the first place is in sight when the review opens
  useEffect(() => {
    root.current?.querySelector<HTMLElement>("[data-place]")?.scrollIntoView({ block: "center" });
  }, [proposal.id, proposal.updatedAt]);

  const head = (place: ReviewPlace) => {
    const n = number(place);
    const decided = decisions[place.key];
    return (
      <div className="proposal-place-head">
        <span className="proposal-place-name">{t("ai.placeN", { n })} · {t(KIND_NAME[place.kind])}</span>
        {decided ? (
          <>
            <span className={`badge${decided === "yes" ? " public" : ""}`}>{decided === "yes" ? t("ai.accepted") : t("ai.declined")}</span>
            {!stale && <button type="button" className="sm ghost" disabled={busy} onClick={() => decide(place, null)}>{t("ai.reopen")}</button>}
          </>
        ) : !stale && (
          <>
            <button type="button" className="sm proposal-no" disabled={busy} aria-label={t("ai.rejectN", { n })} onClick={() => decide(place, "no")}>✕ {t("ai.reject")}</button>
            <button type="button" className="sm proposal-yes" disabled={busy} aria-label={t("ai.acceptN", { n })} onClick={() => decide(place, "yes")}>✓ {t("ai.accept")}</button>
          </>
        )}
      </div>
    );
  };
  /** a place: both sides while it is open; once decided, only the side that stays */
  const sides = (place: ReviewPlace, old: () => ReactNode, now: () => ReactNode) => {
    const decided = decisions[place.key];
    return (
      <section key={place.key} className={`proposal-place is-${place.kind}`} data-place={place.key} data-decided={decided} tabIndex={-1}
        aria-label={t("ai.placeLabel", { n: number(place), kind: t(KIND_NAME[place.kind]) })}>
        {head(place)}
        {decided !== "yes" && place.old && (decided ? old() : <del className="proposal-old">{old()}</del>)}
        {decided !== "no" && place.new && (decided ? now() : <ins className="proposal-new">{now()}</ins>)}
      </section>
    );
  };
  const md = (text: string) => <div className="article-body" dangerouslySetInnerHTML={{ __html: html(text) }} />;

  return (
    <article className="article-read proposal-review" ref={root}>
      <div className="proposal-bar" role="group" aria-label={t("ai.proposal")}>
        <p className="proposal-bar-what">
          <strong>{t("reader.aiProposes", { who: who ?? t("proposals.ai"), n: places.length })}</strong>
          <span className="muted">{stale ? t("ai.proposalStale") : left.length === places.length ? t("ai.nothingWritten") : t("ai.leftN", { n: left.length })}</span>
        </p>
        <div className="proposal-bar-actions">
          <button type="button" className="icon-only sm bordered" aria-label={t("ai.prevPlace")} title={t("ai.prevPlace")} onClick={() => go(-1)}>↑</button>
          <button type="button" className="icon-only sm bordered" aria-label={t("ai.nextPlace")} title={t("ai.nextPlace")} onClick={() => go(1)}>↓</button>
          <button type="button" className="sm ghost" onClick={onLater}>{t("ai.later")}</button>
          {!stale && (
            <>
              <button type="button" className="sm" disabled={busy} onClick={() => onRest("no")}>{left.length === places.length ? t("ai.rejectAll") : t("ai.rejectRest", { n: left.length })}</button>
              <button type="button" className="sm primary" disabled={busy} onClick={() => onRest("yes")}>{left.length === places.length ? t("ai.applyAll") : t("ai.applyRest", { n: left.length })}</button>
            </>
          )}
        </div>
      </div>
      <p className="visually-hidden" role="status">{said}</p>
      {review.title
        ? sides(review.title, () => <h1 className="article-title">{review.title!.old}</h1>, () => <h1 className="article-title">{review.title!.new}</h1>)
        : <h1 className="article-title">{proposal.before.title}</h1>}
      {review.parts.map((part, i) => ("same" in part
        ? <div key={`s${i}`} className="article-body" dangerouslySetInnerHTML={{ __html: html(part.same) }} />
        : sides(part.place, () => md(part.place.old), () => md(part.place.new))))}
    </article>
  );
}
