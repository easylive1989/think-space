import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentJob, AgentPick, AgentScope, AgentStart, AgentThread, AgentWaiting } from "@think/shared";
import { refreshProposals } from "../shell/proposals";
import { api } from "../api/client";

/** how often a running message is read while the panel is open, and while it is not */
const OPEN_MS = 1000;
const CLOSED_MS = 2000;

/** what the agent wrote since it was last looked at: the host puts it on the page */
export interface AgentWrote { job: AgentJob; undone: boolean }

/**
 * AI 生成's conversations on an article (or whiteboard), as the page sees them (docs/superpowers/specs/
 * 2026-11-25-ai-agent-design.md 4.1): the thread used last, read again while a message runs; each new write of the
 * agent (and each undo) is told to the host, which puts the article or whiteboard as it now is on the page.
 */
export function useAgent(scope: AgentScope, id: string, opts: {
  open: boolean; onWrote(w: AgentWrote): void | Promise<void>; off?: boolean;
  /** the thread shown first: undefined, the one used last; null, none (a new one); an id, that one (when it is there) */
  first?: string | null;
}) {
  const [threads, setThreads] = useState<AgentThread[] | null>(null);
  /** the place the threads were read for ("<scope>:<id>"): null when they could not be read; until the effect below runs, threads may be the place's before */
  const [threadsOf, setThreadsOf] = useState<string | null>(null);
  const [threadId, setThreadIdState] = useState<string | null>(null);
  const [jobs, setJobs] = useState<AgentJob[]>([]);
  /** the thread shown whose messages are still to come */
  const [reading, setReading] = useState<string | null>(null);
  /** the proposal that waits here, on whichever thread (the one shown may be another) */
  const [waiting, setWaiting] = useState<AgentWaiting | undefined>(undefined);
  /** a proposal is being applied: the host locks what it would write over */
  const [applying, setApplying] = useState(false);
  const onWrote = useRef(opts.onWrote);
  onWrote.current = opts.onWrote;
  /** by job: how many writes, and whether undone, were seen already (seen at first read: not new) */
  const seen = useRef(new Map<string, string>());
  /** the writes the host is still putting on the page (it fetches them): a later read of the same writes waits too */
  const telling = useRef<Promise<void>>(Promise.resolve());
  const live = useRef({ scope, id });
  live.current = { scope, id };
  /** when this page opened: a message of another tab's, first seen here, counts only when it is newer (with a margin) */
  const since = useRef(Date.now() - 5000);
  /** the thread shown, at once (a read that comes back for another is not shown) */
  const threadRef = useRef<string | null>(null);
  // read as the place is opened: a place opened later (another one, for its thread) takes the one asked for then
  const firstThread = useRef(opts.first);
  firstThread.current = opts.first;
  const setThreadId = useCallback((tid: string | null) => { threadRef.current = tid; setThreadIdState(tid); }, []);

  const take = useCallback((list: AgentJob[], first: boolean) => {
    const told: Promise<void>[] = [];
    for (const job of list) {
      const mark = `${job.changes.length}:${job.undone ? 1 : 0}`;
      const was = seen.current.get(job.id);
      seen.current.set(job.id, mark);
      if (first || was === mark || !(job.changes.length || job.undone)) continue;
      // an old message of another tab's is not news, but its proposal may have been applied only now
      if (was === undefined && job.createdAt < since.current && job.proposal?.status !== "applied") continue;
      told.push(Promise.resolve(onWrote.current({ job, undone: !!job.undone })));
    }
    if (!told.length) return telling.current;
    const before = telling.current;
    const all = Promise.all([before, ...told]).then(() => {}, () => {});
    telling.current = all;
    return all;
  }, []);

  const readThread = useCallback(async (tid: string, first = false) => {
    const view = await api.agentThread(scope, id, tid);
    if (live.current.id !== id) return;
    // the page has the new writes before the message is seen as ended (so the article is not unlocked on the old text)
    await take(view.jobs, first).catch(() => {});
    // another article, or another thread picked meanwhile: not this one's to show
    if (live.current.id !== id || threadRef.current !== tid) return;
    setJobs(view.jobs);
  }, [scope, id, take]);

  // on opening the article: its threads, and the last one used (whatever ran on it from another device is seen)
  useEffect(() => {
    seen.current = new Map();
    telling.current = Promise.resolve();
    setThreads(null);
    setThreadsOf(null);
    setThreadId(null);
    setReading(null);
    setJobs([]);
    setWaiting(undefined);
    setApplying(false);
    // nothing to read: the trial has no AI, nor does an HTML article
    if (opts.off) return;
    let gone = false;
    void api.agentOverview(scope, id).then(async ({ threads: list, waiting: waits }) => {
      if (gone) return;
      setThreads(list);
      setThreadsOf(`${scope}:${id}`);
      setWaiting(waits);
      const want = firstThread.current;
      const last = want === undefined ? list[0] : list.find((t) => t.id === want);
      if (last) {
        setThreadId(last.id);
        setReading(last.id);
        await readThread(last.id, true).finally(() => setReading((r) => (r === last.id ? null : r)));
      }
    }, () => { if (!gone) setThreads([]); });
    return () => { gone = true; };
  }, [scope, id, readThread, opts.off]);

  const running = jobs.some((j) => j.status === "running");
  // while one runs: read again, sooner with the panel open, at once when the tab is looked at again
  useEffect(() => {
    if (!running || !threadId) return;
    let timer = 0;
    const tick = () => {
      void readThread(threadId).catch(() => {}).finally(() => { timer = window.setTimeout(tick, opts.open ? OPEN_MS : CLOSED_MS); });
    };
    timer = window.setTimeout(tick, opts.open ? OPEN_MS : CLOSED_MS);
    const onShow = () => { if (document.visibilityState === "visible") void readThread(threadId).catch(() => {}); };
    document.addEventListener("visibilitychange", onShow);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", onShow); };
  }, [running, threadId, opts.open, readThread]);

  const refreshThreads = useCallback(() => api.agentOverview(scope, id).then((view) => {
    if (live.current.id !== id) return;
    setThreads(view.threads);
    setWaiting(view.waiting);
    // one was applied, let go or proposed: the ribbon's count follows
    refreshProposals();
  }, () => {}), [scope, id]);
  // a message ended: what it proposed waits now (or what waited was taken further)
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !running) void refreshThreads();
    wasRunning.current = running;
  }, [running, refreshThreads]);

  return {
    scope, threads, threadsOf, threadId, jobs, running, waiting, applying,
    /** the conversation to show is being read: it has messages, not here yet (a new one has none to read) */
    opening: !opts.off && jobs.length === 0 && (threads === null ? opts.first !== null : reading !== null && reading === threadId),
    /**
     * the page saw its article or whiteboard change: a message (from another tab or device) may have written it; reads
     * the newest thread (shown, unless one runs on the one shown) and resolves once its writes are told to the host
     */
    async recheck() {
      if (opts.off) return;
      const { threads: list, waiting: waits } = await api.agentOverview(scope, id);
      if (live.current.id !== id) return;
      setThreads(list);
      setWaiting(waits);
      const newest = list[0];
      if (!newest) return;
      if (newest.id !== threadRef.current && !running) setThreadId(newest.id);
      await readThread(newest.id);
    },
    /** sends the owner's message on the thread shown (none: a new thread) */
    async send(start: Omit<AgentStart, "threadId">) {
      const job = await api.startAgent(scope, id, { ...start, ...(threadId ? { threadId } : {}) });
      seen.current.set(job.id, "0:0");
      if (job.threadId !== threadId) {
        setThreadId(job.threadId);
        setJobs([job]);
        // a day's review goes on in the conversation it has, begun elsewhere since: what was said before is read
        if (scope === "review") void readThread(job.threadId, true).catch(() => {});
        void refreshThreads();
      } else setJobs((js) => [...js, job]);
      return job;
    },
    async stop(jobId: string) {
      const job = await api.stopAgent(scope, id, jobId);
      if (threadId) await readThread(threadId);
      return job;
    },
    async undo(jobId: string) {
      await api.undoAgent(scope, id, jobId);
      if (threadId) await readThread(threadId);
    },
    /**
     * writes what a message proposed (the host hears of it as the message's write); whatever came of it, the thread
     * is read again: a proposal the article outran says so from now on. `pick`: only those places of it, picked on the
     * proposal as it was read
     */
    async apply(proposalId: string, ready?: () => Promise<string | null>, pick?: { only: AgentPick; seen: number }): Promise<string | null> {
      // locked from before what is typed is saved until the page has what was written: nothing typed meanwhile is lost
      setApplying(true);
      try {
        const notReady = ready ? await ready() : null;
        if (notReady) return notReady;
        // (no thread shown, as before 問 AI is opened: the proposal's own, so the page hears of the write)
        const tid = threadId ?? (waiting?.proposal.id === proposalId ? waiting.threadId : null);
        try {
          await api.applyAgentProposal(scope, id, proposalId, pick);
        } finally {
          if (tid) await readThread(tid).catch(() => {});
          await refreshThreads();
        }
        return null;
      } finally {
        setApplying(false);
      }
    },
    /** lets what a message proposed go: nothing is written */
    async reject(proposalId: string) {
      try {
        await api.rejectAgentProposal(scope, id, proposalId);
      } finally {
        if (threadId) await readThread(threadId).catch(() => {});
        await refreshThreads();
      }
    },
    /** a proposal's words as AI wrote them (to copy from one that was not applied) */
    proposed: (proposalId: string) => api.agentProposal(scope, id, proposalId),
    /** a board's proposal: what it would add, change and remove */
    proposedBoard: (proposalId: string) => api.boardProposal(id, proposalId),
    /** a new, empty conversation: made on the server with its first message */
    fresh() { setThreadId(null); setJobs([]); },
    async pick(tid: string) {
      setThreadId(tid);
      setJobs([]);
      setReading(tid);
      await readThread(tid, true).finally(() => setReading((r) => (r === tid ? null : r)));
    },
    async remove(tid: string) {
      await api.deleteAgentThread(scope, id, tid);
      if (tid === threadId) { setThreadId(null); setJobs([]); }
      await refreshThreads();
    },
  };
}

export type Agent = ReturnType<typeof useAgent>;
