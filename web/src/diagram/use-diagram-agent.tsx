import { useEffect, useRef, useState, type RefObject } from "react";
import { openAsk, useAskLaunch, useAskPlace, useAskPlaceNone } from "../shell/ask-launch";
import type { AgentJob, AgentStart, BoardPlace } from "@think/shared";
import { useAgent } from "../ai/use-agent";
import { useBoardReview } from "../ai/use-board-review";
import { reviewCss } from "./board-review";
import { usePanelHead } from "./use-overlay";
import { t } from "../i18n";
import { leaving } from "../ui/leaving";

/**
 * AI 生成 on a diagram's page, a mind map's or a causal loop diagram's
 * (docs/superpowers/specs/2026-11-26-mindmap-ai-connector-design.md 3.2, 2026-11-26-loop-diagram-ai-connector-design.md):
 * the agent writes the board on the server; each write (and each
 * undo) is taken in as it lands and what it wrote is shown, and with the panel shut a toast says what it did.
 * In a panel beside what is read, narrower than a phone's layout takes (as Excalidraw's does), it is
 * a drawer at the bottom; and what opens over the board starts under the title row and the tools, however many lines
 * the tools wrap to in it.
 */

/** while this tab cannot read what AI 生成 wrote (it saves, or the network is down): tries again this often, this many times */
const AGENT_RETRY_MS = 3000;
const AGENT_RETRIES = 5;
const UNDONE = t("diagram.undone");
const TOAST_MS = 15_000;

/** what the page lends 問 AI's dialog with its board: what goes along with a message, and where it wrote */
export interface DiagramAgentPanel {
  /** said under the box (已選 3 個節點) */
  selectedNote?: string | null;
  context?: () => Pick<AgentStart, "selection" | "cursor" | "selected" | "view">;
  /** made ready before a message leaves: a reason not to send, or null */
  beforeSend?: () => Promise<string | null>;
  onShow?(job: AgentJob): void;
}

export interface DiagramAgentOptions {
  spaceId: string;
  owner: boolean;
  /** the page is the panel beside what is read */
  inPanel: boolean;
  pageEl: RefObject<HTMLDivElement | null>;
  headEl: RefObject<HTMLDivElement | null>;
  /** the server's copy taken in (true when it was) */
  pull(): Promise<boolean | "later">;
  /** the page is being left */
  left(): boolean;
  /** a write taken in: what it wrote is shown on the board; the toast's words (AI 加了 2 個節點) */
  took(job: AgentJob): string;
  /** the toast's 復原 could not put it back */
  undoRefused: string;
  showNotice(text: string): void;
  /** a change of a proposal looked at on the board: brought into view (when it is drawn) */
  show(ids: string[]): void;
  /** the diagram's elements as they are (a mind map's) */
  board?(): readonly BoardPlace[];
}

export function useDiagramAgent(opts: DiagramAgentOptions) {
  const o = useRef(opts);
  o.current = opts;
  const { owner, inPanel, pageEl, headEl } = opts;
  const off = !owner || __TRIAL__;

  // AI is 問 AI's dialog (docs/superpowers/specs/2026-12-16-one-ai-entry-design.md): the page lends it this board
  const open = useAskLaunch().open;
  const openRef = useRef(open);
  openRef.current = open;
  /** a conversation of this board's in the dialog (none: a new one, on this board) */
  const openOn = (threadId?: string) => openAsk(threadId, null, threadId ? { scope: "space", scopeId: opts.spaceId } : undefined);

  const [toast, setToast] = useState<{ job: AgentJob; text: string } | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);
  const agent = useAgent("space", opts.spaceId, {
    open, off, first: null,
    onWrote: async ({ job, undone }) => {
      let pulled = await o.current.pull();
      for (let i = 0; pulled !== true && i < AGENT_RETRIES && !o.current.left(); i++) {
        await new Promise((r) => window.setTimeout(r, AGENT_RETRY_MS));
        pulled = await o.current.pull();
      }
      if (o.current.left()) return;
      const text = undone ? UNDONE : o.current.took(job);
      if (openRef.current) return;
      setToast({ job, text });
      window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => setToast(null), TOAST_MS);
    },
  });
  /** what AI 生成 is writing, read before the page takes in what changed (so its writes are not 有新的變更) */
  const recheck = async () => { if (!off) await agent.recheck().catch(() => {}); };

  usePanelHead(inPanel, pageEl, headEl);

  // a proposal looked at on the board itself (board-review.ts): drawn as proposed, each change marked, some left out
  const before = useRef<(() => Promise<string | null>) | undefined>(undefined);
  const review = useBoardReview(agent, {
    before: () => before.current?.(),
    left: () => o.current.left(),
    showNotice: (text) => o.current.showNotice(text),
    show: (step) => { if (step.kind !== "chart") o.current.show([step.id]); },
    pageEl, canDecline: true, board: () => o.current.board?.() ?? [],
  });
  const openReview = review.open;
  const steps = review.steps;
  // a marked node or link pressed: that change is the one looked at
  const reviewing = !!review.proposal;
  const stepIds = steps.map((s2) => s2.id).join(" ");
  const pick = useRef(review.pick);
  pick.current = review.pick;
  useEffect(() => {
    const el = pageEl.current;
    if (!reviewing || !el) return;
    const ids = stepIds.split(" ");
    const onClick = (e: MouseEvent) => {
      const hit = (e.target as Element).closest<HTMLElement | SVGElement>("[data-node], [data-link], .mind-node[data-id]")?.dataset;
      const at = ids.indexOf(hit?.node ?? hit?.link ?? hit?.id ?? "");
      if (at >= 0) pick.current(at);
    };
    el.addEventListener("click", onClick);
    return () => el.removeEventListener("click", onClick);
  }, [reviewing, stepIds, pageEl]);

  /** a proposal waits and the dialog is shut: said on the board, with the way to it (nothing else shows it there) */
  const waits = !off && !open && !reviewing && !agent.running && !toast ? agent.waiting : undefined;
  const seeProposal = () => openOn(agent.waiting?.threadId);

  // what the page lends with its board, as its last render said (read when the dialog sends)
  const lent = useRef<DiagramAgentPanel>({});
  useAskPlaceNone(off && !inPanel ? opts.spaceId : null);
  useAskPlace(!off && !inPanel ? {
    scope: "space", id: opts.spaceId, agent,
    get selectedNote() { return lent.current.selectedNote ?? null; },
    context: () => lent.current.context?.() ?? {},
    beforeSend: async () => (lent.current.beforeSend ? lent.current.beforeSend() : null),
    review: () => void openReview(),
    show: (job) => lent.current.onShow?.(job),
  } : null);

  /** the toast and the review's bar */
  const render = (panel: DiagramAgentPanel) => {
    before.current = panel.beforeSend;
    lent.current = panel;
    return (
    <>
      {review.bar("", <style>{reviewCss(steps, review.step?.id ?? null)}</style>)}
      {toast && !open && (
        <div ref={leaving} className="toast ai-toast" role="status">
          {toast.text}
          {!toast.job.undone && toast.text !== UNDONE && (
            <button className="link" onClick={() => {
              const { job } = toast;
              setToast(null);
              agent.undo(job.id).catch(() => o.current.showNotice(o.current.undoRefused));
            }}>{t("diagram.undo")}</button>
          )}
          <button className="link" onClick={() => { setToast(null); openOn(toast.job.threadId); }}>{t("diagram.viewChat")}</button>
        </div>
      )}
      {waits && (
        <div ref={leaving} className="toast ai-toast ai-waits" role="status">
          {t("diagram.aiProposes", { who: waits.source ?? t("proposals.ai"), n: waits.proposal.places })}
          <button className="link" onClick={() => void openReview()}>{t("ai.seeDiff")}</button>
          <button className="link" onClick={seeProposal}>{t("reader.seeThread")}</button>
        </div>
      )}
    </>
    );
  };

  return {
    open, recheck, render,
    /** a proposal is looked at on the board: it is drawn as proposed and nothing on it is edited meanwhile */
    review: review.proposal ? { proposal: review.proposal } : null,
  };
}
