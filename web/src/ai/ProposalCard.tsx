import { useEffect, useRef, useState } from "react";
import { articleHunks, boardChanges, markdownAsText, type AgentJob, type ArticleProposal, type BoardChange } from "@think/shared";
import { ApiError } from "../api/client";
import { CHANGE_SIGNS, CHANGE_WORDS, changeWords } from "./board-change-words";
import type { Agent } from "./use-agent";
import { t } from "../i18n";
import { iconProps } from "../canvas/icon-props";

const CheckIcon = () => <svg {...iconProps} strokeWidth={1.6}><circle cx="10" cy="10" r="7" /><path d="m7 10.2 2.1 2.1L13.2 8" /></svg>;

/** how many of an article proposal's places the card shows (the rest is counted; 看差異 shows them all) */
const SHOWN_PLACES = 3;
/** a line of a place, as text, short */
const placeLine = (blocks: string[]) => markdownAsText(blocks.join("\n\n")).split("\n").find((l) => l.trim()) ?? "";
/** what an article's proposal would take out (−) and put in (+), a line for each place */
function ArticleProposalList({ id, at, read }: { id: string; at: number; read(proposalId: string): Promise<ArticleProposal> }) {
  const [proposal, setProposal] = useState<ArticleProposal | null>(null);
  const reader = useRef(read);
  reader.current = read;
  useEffect(() => {
    let gone = false;
    void reader.current(id).then((p) => { if (!gone) setProposal(p); }, () => {});
    return () => { gone = true; };
  }, [id, at]);
  const shown = useRef<HTMLUListElement>(null);
  useEffect(() => { shown.current?.scrollIntoView({ block: "nearest" }); }, [proposal]);
  if (!proposal) return null;
  const rows: { sign: "+" | "−"; text: string; key: string }[] = [];
  if (proposal.before.title !== proposal.after.title) {
    rows.push({ sign: "−", text: proposal.before.title, key: "t-" }, { sign: "+", text: proposal.after.title, key: "t+" });
  }
  const hunks = articleHunks(proposal.before.body, proposal.after.body);
  for (const [i, h] of hunks.slice(0, SHOWN_PLACES).entries()) {
    if (h.removed.length) rows.push({ sign: "−", text: placeLine(h.removed), key: `${i}-` });
    if (h.added.length) rows.push({ sign: "+", text: placeLine(h.added), key: `${i}+` });
  }
  if (!rows.length) return null;
  return (
    <ul ref={shown} className="agent-proposal-diff" aria-label={t("ai.listLabel")}>
      {rows.map((r) => (
        <li key={r.key} className={r.sign === "+" ? "is-added" : "is-removed"}>
          <span className="agent-proposal-sign" aria-hidden="true">{r.sign}</span>
          <span className="agent-proposal-words">{r.text}</span>
        </li>
      ))}
      {hunks.length > SHOWN_PLACES && <li className="muted">{t("ai.morePlaces", { n: hunks.length - SHOWN_PLACES })}</li>}
    </ul>
  );
}

/** how many of a board proposal's changes the card lists (the rest is counted) */
const LISTED = 12;
/** what a board's proposal would add, change and remove, one a line (those with the same words together, counted) */
function BoardProposalList({ id, at, read }: { id: string; at: number; read(proposalId: string): Promise<Parameters<typeof boardChanges>[0]> }) {
  const [changes, setChanges] = useState<BoardChange[] | null>(null);
  const reader = useRef(read);
  reader.current = read;
  // read again when a message added to it (`at`: how many places it holds)
  useEffect(() => {
    let gone = false;
    void reader.current(id).then((p) => { if (!gone) setChanges(boardChanges(p)); }, () => {});
    return () => { gone = true; };
  }, [id, at]);
  // the list arrives after the panel scrolled to its last message: bring it into view
  const shown = useRef<HTMLUListElement>(null);
  useEffect(() => { shown.current?.scrollIntoView({ block: "nearest" }); }, [changes]);
  if (!changes?.length) return null;
  const rows = new Map<string, { change: BoardChange["change"]; words: string; n: number }>();
  for (const c of changes) {
    const words = changeWords(c);
    const key = `${c.change}\n${words}`;
    const row = rows.get(key);
    if (row) row.n++; else rows.set(key, { change: c.change, words, n: 1 });
  }
  const list = [...rows.values()];
  return (
    <ul ref={shown} className="agent-proposal-list" aria-label={t("ai.listLabel")}>
      {list.slice(0, LISTED).map((r, i) => (
        <li key={i} className={`is-${r.change}`}>
          <span className="agent-proposal-sign" aria-hidden="true">{CHANGE_SIGNS[r.change]}</span>
          <span className="agent-proposal-kind">{CHANGE_WORDS[r.change]}</span>
          <span className="agent-proposal-words">{r.words}{r.n > 1 && <span className="muted">{t("ai.listTimes", { n: r.n })}</span>}</span>
        </li>
      ))}
      {list.length > LISTED && <li className="muted">{t("ai.listMore", { n: list.length - LISTED })}</li>}
    </ul>
  );
}

/**
 * What a message on an article or a board proposed, and what it wrote once applied
 * (docs/superpowers/specs/2026-12-02-ai-proposals-design.md; in 問 AI's dialog since
 * docs/superpowers/specs/2026-12-16-one-ai-entry-design.md): 看差異, 拒絕, 套用, and 復原這次 once it is written.
 */
export function JobProposal({ job, agent, beforeSend, onReview, onShow, onProblem }: {
  job: AgentJob;
  agent: Agent;
  /** made ready before anything is written (an editor's draft saved): a reason not to, or null */
  beforeSend?: (() => Promise<string | null>) | undefined;
  /** shows what it would change on the page itself; none: the place is not the page shown */
  onReview?: (() => void) | undefined;
  /** shows where it wrote on the page */
  onShow?: (() => void) | undefined;
  onProblem(problem: string | null): void;
}) {
  const [copied, setCopied] = useState(false);
  const proposal = job.proposal;
  const wrote = job.changes.length > 0;
  const busy = agent.running;
  const failed = (err: unknown, quiet: string[] = []) => {
    if (err instanceof ApiError && quiet.includes(err.code)) return;
    onProblem(err instanceof ApiError && err.code === "changed_since" ? t("ai.undoStale") : err instanceof ApiError && err.code === "nothing_to_undo" ? t("ai.nothingToUndo") : t("ai.failed"));
  };
  const apply = async (id: string) => {
    onProblem(null);
    try {
      const notReady = await agent.apply(id, beforeSend);
      if (notReady) onProblem(notReady);
    } catch (err) { failed(err, ["changed_since", "proposal_closed"]); }
  };
  const reject = async (id: string) => {
    onProblem(null);
    try { await agent.reject(id); } catch (err) { failed(err, ["proposal_closed"]); }
  };
  const undo = async () => {
    onProblem(null);
    try {
      const notReady = beforeSend ? await beforeSend() : null;
      if (notReady) { onProblem(notReady); return; }
      await agent.undo(job.id);
    } catch (err) { failed(err); }
  };
  const copy = async (id: string) => {
    onProblem(null);
    try {
      // a board's: the words of what it would have added or changed, one a line
      const words = agent.scope === "space"
        ? boardChanges(await agent.proposedBoard(id)).flatMap((c) => (c.change !== "removed" && c.label ? [c.label] : [])).join("\n")
        : (await agent.proposed(id)).after.body;
      await navigator.clipboard.writeText(words);
      setCopied(true);
    } catch (err) { failed(err); }
  };
  if (job.status === "running" || (!proposal && !wrote)) return null;
  return (
    <>
      {proposal && proposal.status !== "applied" && (
        <div className={`agent-proposal is-${proposal.status}`} role="group" aria-label={t("ai.proposal")}>
          {proposal.status === "pending" && (
            <>
              <span className="agent-proposal-what"><span className="badge">{t("ai.proposalBadge")}</span>{t("ai.proposedN", { n: proposal.places })}</span>
              <span className="agent-proposal-actions">
                {onReview && <button type="button" className="sm link" onClick={onReview}>{t("ai.seeDiff")}</button>}
                <button type="button" className="sm" disabled={busy} onClick={() => void reject(proposal.id)}>{t("ai.reject")}</button>
                <button type="button" className="sm primary" disabled={busy} onClick={() => void apply(proposal.id)}>{t("ai.apply")}</button>
              </span>
              {agent.scope === "space"
                ? <BoardProposalList id={proposal.id} at={proposal.places} read={agent.proposedBoard} />
                : <ArticleProposalList id={proposal.id} at={proposal.places} read={agent.proposed} />}
            </>
          )}
          {proposal.status === "rejected" && <span className="muted">{t("ai.rejected")}</span>}
          {proposal.status === "outdated" && (
            <>
              <span>{t("ai.proposalOutdated")}</span>
              <span className="agent-proposal-actions">
                <button type="button" className="sm" onClick={() => void copy(proposal.id)}>{copied ? t("ai.copied") : t("ai.copyProposed")}</button>
              </span>
            </>
          )}
        </div>
      )}
      {wrote && (
        <div className="agent-did">
          <span className="agent-did-mark" aria-hidden="true"><CheckIcon /></span>
          {job.undone ? <span className="muted">{t("ai.undone")}</span> : (
            <>
              <span>{proposal?.declined ? t("ai.appliedSomeN", { n: proposal.places, m: proposal.declined }) : proposal ? t("ai.appliedN", { n: proposal.places }) : t("ai.changedN", { n: job.changes.length })}</span>
              {onShow && <button type="button" className="sm link" onClick={onShow}>{t("ai.seeChanges")}</button>}
              <button type="button" className="sm" onClick={() => void undo()}>{t("ai.undoThis")}</button>
            </>
          )}
        </div>
      )}
    </>
  );
}
