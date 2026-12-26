import {
  AGENT_KEEP_PER_THREAD, attachmentBytes, type WriteAttachment, agentKeepThreads, hideKeys, type AgentFailure, type AgentJob, type AgentPick, type AgentPlaceThread, type AgentScope, type AgentStart, type AgentStepView,
  type AgentThread, type AgentThreadView, type AgentWaiting, type AiProvider, type RequestKeys,
} from "@think/shared";
import { AGENT_JOBS_AT_ONCE, AGENT_LIMIT_MS, agentTurnsOf, pickResent, threadTitle } from "../domain/agent-job";
import { attachmentsAsk, attachmentsLeftOut } from "../domain/attachments";
import type { AgentAttachments, KeptAttachment } from "./agent-attachments";
import { DomainError } from "../domain/errors";
import type { AgentChangeRecord, AgentJobUsed, AgentProposalRecord, AgentRepository } from "../domain/repositories";
import { runAgentLoop, type AgentTool } from "./agent-loop";
import type { AgentModel, AgentTurn, AgentUsage } from "./agent-model";
import type { AiChoiceService } from "./ai-settings";

/** what a message's tools may do besides their own work: keep what they wrote, to undo it and to show it */
export interface AgentContext {
  /** the message's id */
  jobId: string;
  /** keeps a write (call it in the write's own transaction) */
  record(change: Omit<AgentChangeRecord, "seq">): void;
  /** the keys the owner's request brought (for the tools that ask another model: 生圖) */
  keys: RequestKeys;
  /**
   * what the agent proposes there instead of writing (docs/superpowers/specs/2026-12-02-ai-proposals-design.md): one
   * proposal waits for the owner at most, and a later message goes on with it
   */
  proposals: {
    /** the one that waits, whichever message made it */
    pending(): Pick<AgentProposalRecord, "base" | "content" | "places"> | undefined;
    /** makes it, or writes it again: it is this message's now */
    put(proposal: Pick<AgentProposalRecord, "base" | "content" | "places">): void;
    /** the one that waits was made on a version that is no more: it can never be applied */
    outdate(): void;
    /** the one that waits came to change nothing: it goes */
    withdraw(): void;
  };
}

/**
 * keeps a proposal's write to undo it; `kept`: only some of its places were written, and the proposal is kept as what
 * was written (its content, and how many places that is)
 */
type AgentApplied = (change: Omit<AgentChangeRecord, "seq">, kept?: Pick<AgentProposalRecord, "content" | "places">) => void;

/** what the agent works on: an article (Task 3), a whiteboard (Task 8), or the whole site to answer from (問 AI) */
export interface AgentHost {
  scope: AgentScope;
  /** DomainError when it cannot be worked on ("article_not_found", "html_article"…) */
  check(scopeId: string): void;
  /** the rules, the tools, and what goes before the owner's words (what they selected, where the cursor is) */
  prepare(scopeId: string, start: AgentStart, context: AgentContext): { system: string; tools: AgentTool[]; preface: string };
  /** puts back what a message wrote; DomainError "changed_since" when it was changed after and nothing is written */
  undo(scopeId: string, changes: AgentChangeRecord[]): void;
  /**
   * writes what a proposal holds, and keeps the write with `wrote` (in the write's own transaction) to undo it;
   * DomainError "changed_since" when it was changed after the proposal was made and nothing is written. `only`: just
   * those of its places (none of them: "nothing", and nothing is written)
   */
  apply?(scopeId: string, proposal: AgentProposalRecord, wrote: AgentApplied, only?: AgentPick): void | "nothing";
}

/**
 * AI 生成's messages (docs/superpowers/specs/2026-11-25-ai-agent-design.md): each runs on the server to its end, with
 * the key the request brought (held in memory until it ends, never written), and writes the article or whiteboard
 * itself; whoever has it open sees the change. A thread's messages are kept; a running one's words only in memory.
 */
export interface AgentJobService {
  /** an article's or whiteboard's threads, the one used last first */
  threads(scope: AgentScope, scopeId: string): AgentThread[];
  /** every place's threads (問 AI's, each article's and board's), the one used last first, with the place's name */
  allThreads(): AgentPlaceThread[];
  /** a thread and its messages; pending: only the newest and what runs. DomainError "thread_not_found" */
  thread(scope: AgentScope, scopeId: string, threadId: string, pending?: boolean): AgentThreadView;
  /** DomainError "thread_not_found", "ai_busy" (a message runs on it) */
  deleteThread(scope: AgentScope, scopeId: string, threadId: string): void;
  /**
   * starts the owner's message (on its thread, or a new one); DomainError from the host, "thread_not_found", "ai_busy"
   * (one runs here already, or the account's run at once), "no_api_key" (nothing is started or kept)
   */
  start(scope: AgentScope, scopeId: string, start: AgentStart, keys: RequestKeys): AgentJob;
  /** stops a message that runs; what it wrote stays (it may be undone). DomainError "job_not_found" */
  stop(scope: AgentScope, scopeId: string, jobId: string): AgentJob;
  /** puts back what a message wrote; DomainError "job_not_found", "ai_busy" (it runs), "nothing_to_undo", "changed_since" */
  undo(scope: AgentScope, scopeId: string, jobId: string): AgentJob;
  /** the proposal that waits for the owner there, and the thread it is shown on (whichever thread is open) */
  waiting(scope: AgentScope, scopeId: string): AgentWaiting | undefined;
  /** a proposal in full; DomainError "proposal_not_found" */
  proposal(scope: AgentScope, scopeId: string, proposalId: string): AgentProposalRecord;
  /**
   * writes what a proposal holds (it can be undone as its message's write); DomainError "proposal_not_found", "ai_busy"
   * (a message runs there), "proposal_closed" (applied, rejected or outdated already), "changed_since" (it is outdated now)
   */
  applyProposal(scope: AgentScope, scopeId: string, proposalId: string, pick?: { only?: AgentPick; seen?: number }): AgentJob;
  /**
   * for a write from outside the site (the Claude connector, the CLI), which is proposed like the agent's: the proposal
   * that waits there, to add to. What it puts is kept on a "message" of that source (no words, only the proposal), on
   * the source's own thread there. DomainError "ai_busy" (a message runs there), "proposal_waiting" (another's proposal
   * waits there: the site's AI 生成's, another source's)
   */
  outside(scope: Exclude<AgentScope, "ask" | "review">, scopeId: string, source: string): AgentContext;
  /** to read what waits there as proposed, whoever made it: nothing can be put */
  proposed(scope: Exclude<AgentScope, "ask" | "review">, scopeId: string): AgentContext;
  /** every proposal that waits for the owner, the one added to last first */
  waitingAll(): (AgentProposalRecord & { source?: string })[];
  /** lets a proposal go: nothing is written; the same DomainErrors but "changed_since" */
  rejectProposal(scope: AgentScope, scopeId: string, proposalId: string): AgentJob;
  /** stops every message that runs (the account was disabled); their keys go with them */
  stopAll(): void;
  /** resolves when nothing runs (for tests) */
  idle(): Promise<void>;
}

interface Running { id: string; scope: AgentScope; threadId: string; stop: AbortController; words: string; steps: AgentStepView[]; asks: number; tokens?: AgentJobUsed["tokens"]; done: Promise<void> }

/** threads listed together at most (問 AI keeps 50, each article and board 20) */
const ALL_THREADS_MAX = 300;

const FAILURES: Record<string, AgentFailure> = {
  invalid_key: "invalid_key", rate_limited: "rate_limited", refused: "refused", cut_off: "cut_off", bad_answer: "bad_answer",
};

export function createAgentJobService(deps: {
  repo: AgentRepository;
  hosts: AgentHost[];
  settings: AiChoiceService;
  models: Partial<Record<AiProvider, AgentModel>>;
  now: () => number;
  newId: () => string;
  /** an article's or board's name (a review's: its day's); undefined: it is not there any more */
  placeName?: (scope: Exclude<AgentScope, "ask">, id: string) => string | undefined;
  /** a message's time at most (tests make it short) */
  limitMs?: number;
  /** steps a message takes at most (tests make it few) */
  maxSteps?: number;
  /** what the owner attaches is kept for the rest of its thread (without it: sent with its message alone) */
  attachments?: AgentAttachments;
  /** room on the account's disk for a message's attachments, until release (http/quota.ts's reserveUpload) */
  reserve?: (bytes: number) => { release(): void } | "quota_exceeded" | "uploads_busy";
}): AgentJobService {
  const { repo } = deps;
  repo.failRunning();
  /** removes the files of the messages that went (a thread deleted, or pushed out by newer ones) */
  const sweep = () => {
    deps.attachments?.sweep().catch((err) => console.error("AI attachments: could not remove a file:", err instanceof Error ? err.message : err));
  };
  sweep();
  const hosts = new Map(deps.hosts.map((h) => [h.scope, h]));
  /** by `${scope}:${scopeId}`: the message that runs there */
  const running = new Map<string, Running>();
  const at = (scope: AgentScope, scopeId: string) => `${scope}:${scopeId}`;
  const hostOf = (scope: AgentScope) => {
    const h = hosts.get(scope);
    if (!h) throw new DomainError("job_not_found");
    return h;
  };

  const live = (key: string, job: AgentJob): AgentJob => {
    if (job.status !== "running") return job;
    const r = running.get(key);
    if (r?.id === job.id) return { ...job, reply: r.words, steps: [...r.steps] };
    repo.finish(job.id, { status: "failed", reply: job.reply, steps: job.steps, error: "interrupted" });
    return { ...job, status: "failed", error: "interrupted" };
  };
  const found = (scope: AgentScope, scopeId: string, jobId: string) => {
    const job = repo.job(scope, scopeId, jobId);
    if (!job) throw new DomainError("job_not_found");
    return job;
  };
  /** a proposal the owner may decide on now */
  const waiting = (scope: AgentScope, scopeId: string, proposalId: string) => {
    const proposal = repo.proposal(scope, scopeId, proposalId);
    if (!proposal) throw new DomainError("proposal_not_found");
    if (running.has(at(scope, scopeId))) throw new DomainError("ai_busy");
    if (proposal.status !== "pending") throw new DomainError("proposal_closed");
    return proposal;
  };

  /** what a message used until now, as it ends */
  const usedBy = (r: Running): AgentJobUsed => ({ endedAt: deps.now(), asks: r.asks, ...(r.tokens ? { tokens: r.tokens } : {}) });
  const count = (r: Running, u: AgentUsage) => {
    const t = r.tokens ?? { input: 0, cached: 0, output: 0 };
    r.tokens = { input: t.input + u.inputTokens, cached: t.cached + u.cachedTokens, output: t.output + u.outputTokens };
  };

  /** a failure in the log names its message (agent_jobs.id), never its words */
  const logFailure = (job: AgentJob, r: Running, why: string | undefined, keys: RequestKeys) => {
    const at = `${r.scope}, ${job.model}, ask ${r.asks}, ${r.steps.length} tool calls`;
    console.error(`AI 生成 failed: message ${job.id} (${at}): ${why ? hideKeys(why, keys) : "no reason given"}`);
  };

  const run = async (key: string, job: AgentJob, makeTurns: () => Promise<AgentTurn[]>, prepared: ReturnType<AgentHost["prepare"]>, r: Running, model: AgentModel, config: Parameters<AgentModel["step"]>[1], keys: RequestKeys) => {
    const limit = AbortSignal.any([r.stop.signal, AbortSignal.timeout(deps.limitMs ?? AGENT_LIMIT_MS)]);
    try {
      const turns = await makeTurns();
      const end = await runAgentLoop({
        model, config, system: prepared.system, turns, tools: prepared.tools, signal: limit, webSearch: job.webSearch === true,
        onText: (delta) => { r.words += delta; },
        onStep: (step) => { r.steps.push(step); },
        onAsk: () => { r.asks++; },
        onUsage: (usage) => count(r, usage),
        ...(deps.maxSteps ? { maxSteps: deps.maxSteps } : {}),
      });
      if (r.stop.signal.aborted) return;
      if (end.ok) {
        repo.finish(job.id, { status: "done", reply: end.text, steps: r.steps, used: usedBy(r), ...(end.limited ? { limited: true } : {}) });
        return;
      }
      const error: AgentFailure = end.reason === "stopped" ? "timeout" : FAILURES[end.reason] ?? "error";
      if (error === "error") logFailure(job, r, end.detail, keys);
      repo.finish(job.id, {
        status: "failed", reply: end.text, steps: r.steps, error, used: usedBy(r),
        ...(end.detail && error !== "error" ? { detail: hideKeys(end.detail, keys) } : {}),
      });
    } catch (err) {
      logFailure(job, r, err instanceof Error ? err.message : String(err), keys);
      repo.finish(job.id, { status: "failed", reply: r.words, steps: r.steps, error: "error", used: usedBy(r) });
    } finally {
      if (running.get(key) === r) running.delete(key);
    }
  };

  return {
    threads: (scope, scopeId) => repo.threads(scope, scopeId),
    allThreads() {
      const names = new Map<string, string | undefined>();
      return repo.allThreads(ALL_THREADS_MAX).map(({ scope, scopeId, thread }) => {
        if (scope === "ask") return { ...thread, scope, scopeId };
        const key = at(scope, scopeId);
        if (!names.has(key)) names.set(key, deps.placeName?.(scope, scopeId));
        const name = names.get(key);
        return { ...thread, scope, scopeId, ...(name === undefined ? { gone: true as const } : { name }) };
      });
    },

    thread(scope, scopeId, threadId, pending = false) {
      const thread = repo.thread(scope, scopeId, threadId);
      if (!thread) throw new DomainError("thread_not_found");
      const jobs = repo.jobs(threadId).map((j) => live(at(scope, scopeId), j));
      return { thread, jobs: pending ? jobs.filter((j, i) => j.status === "running" || i === jobs.length - 1) : jobs };
    },

    deleteThread(scope, scopeId, threadId) {
      if (!repo.thread(scope, scopeId, threadId)) throw new DomainError("thread_not_found");
      if (running.get(at(scope, scopeId))?.threadId === threadId) throw new DomainError("ai_busy");
      repo.deleteThread(threadId);
      sweep();
    },

    start(scope, scopeId, start, keys) {
      const host = hostOf(scope);
      host.check(scopeId);
      const key = at(scope, scopeId);
      if (running.has(key) || running.size >= AGENT_JOBS_AT_ONCE) throw new DomainError("ai_busy");
      let thread = start.threadId ? repo.thread(scope, scopeId, start.threadId)
        // a day is gone over in one conversation: begun from two tabs or devices, it is the same one
        : scope === "review" ? repo.threads(scope, scopeId)[0] : undefined;
      if (start.threadId && !thread) throw new DomainError("thread_not_found");
      // before anything is kept: without the key there is no message, only a refusal
      const config = deps.settings.forRunning(keys);
      const model = deps.models[config.provider];
      if (!model) throw new DomainError("no_api_key");
      // what is attached is kept with the thread: it needs room on the account's disk (nothing is kept without)
      const newBytes = start.files.reduce((n, f) => n + attachmentBytes(f), 0);
      const reserved = start.files.length > 0 && deps.attachments && deps.reserve ? deps.reserve(newBytes) : undefined;
      if (typeof reserved === "string") throw new DomainError(reserved);
      const room = reserved;
      const agentModel: AgentModel = model;
      try {
        return begin();
      } catch (err) {
        room?.release();
        throw err;
      }
    function begin(): AgentJob {
      const now = deps.now();
      if (!thread) {
        thread = { id: deps.newId(), title: threadTitle(start.text), createdAt: now, updatedAt: now };
        repo.addThread(scope, scopeId, thread, agentKeepThreads(scope));
      }
      const before = repo.jobs(thread.id);
      const job: AgentJob = {
        id: deps.newId(), threadId: thread.id, createdAt: now, text: start.text, files: start.files.length,
        status: "running", reply: "", steps: [], changes: [], model: config.model, ...(start.within ? { within: start.within } : {}),
        // a day's review asks about the owner's own day: no web search (the dialog doesn't offer it)
        ...(start.webSearch === true && scope !== "review" ? { webSearch: true as const } : {}),
      };
      const context: AgentContext = {
        jobId: job.id, keys, record: (change) => repo.addChange(job.id, change),
        proposals: {
          pending: () => repo.pendingProposal(scope, scopeId),
          put(proposal) {
            const was = repo.pendingProposal(scope, scopeId);
            const at = deps.now();
            repo.putProposal({ id: was?.id ?? deps.newId(), scope, scopeId, jobId: job.id, status: "pending", createdAt: was?.createdAt ?? at, updatedAt: at, ...proposal });
          },
          outdate() {
            const was = repo.pendingProposal(scope, scopeId);
            if (was) repo.endProposal(was.id, "outdated", deps.now());
          },
          withdraw() {
            const was = repo.pendingProposal(scope, scopeId);
            if (was) repo.dropProposal(was.id);
          },
        },
      };
      const prepared = host.prepare(scopeId, start, context);
      repo.addJob(scope, scopeId, job, AGENT_KEEP_PER_THREAD);
      // an older message pushed out of the thread takes its files with it
      sweep();
      const said = agentTurnsOf(before, start.text);
      /**
       * the conversation the model reads: what was attached goes along with its own message, this one's and (kept,
       * 2026-12-02) the thread's earlier ones', the newest while they fit; the rest are named as left out
       */
      const makeTurns = async (): Promise<AgentTurn[]> => {
        if (deps.attachments && start.files.length) {
          try {
            await deps.attachments.keep(job.id, start.files, now);
          } catch (err) {
            console.error(`AI attachments: could not keep a file of message ${job.id}:`, err instanceof Error ? err.message : err);
          } finally {
            room?.release();
          }
        }
        const earlier = said.slice(0, -1);
        const kept = deps.attachments?.of(earlier.flatMap((t) => t.jobs ?? [])) ?? [];
        const perTurn = earlier.map((t) => kept.filter((f) => t.jobs?.includes(f.jobId)));
        const { sent, left } = pickResent(perTurn, { count: start.files.length, bytes: newBytes });
        const read = new Map<string, WriteAttachment>();
        const gone: KeptAttachment[] = [];
        for (const f of kept.filter((k) => sent.has(k.id))) {
          const file = await deps.attachments!.read(f).catch(() => undefined);
          if (file) read.set(f.id, file);
          else gone.push(f);
        }
        const leftOut = [...kept.filter((k) => left.includes(k.id)), ...gone];
        const asTurn = (text: string, files: readonly WriteAttachment[], also: string[] = []): AgentTurn => ({
          role: "user",
          text: [attachmentsAsk(files), ...also, text].filter(Boolean).join("\n\n"),
          ...(files.some((f) => f.kind === "image")
            ? { images: files.flatMap((f) => (f.kind === "image" ? [{ mediaType: f.mediaType, base64: f.base64 }] : [])) } : {}),
          ...(files.some((f) => f.kind === "pdf") ? { pdfs: files.flatMap((f) => (f.kind === "pdf" ? [{ name: f.name, base64: f.base64 }] : [])) } : {}),
        });
        return said.map((t, i): AgentTurn => {
          if (t.role === "assistant") return { role: "assistant", text: t.text, calls: [] };
          if (i < said.length - 1) return asTurn(t.text, perTurn[i]!.flatMap((f) => (read.has(f.id) ? [read.get(f.id)!] : [])));
          return asTurn(t.text, start.files, [attachmentsLeftOut(leftOut), prepared.preface]);
        });
      };
      const r: Running = { id: job.id, scope, threadId: thread.id, stop: new AbortController(), words: "", steps: [], asks: 0, done: Promise.resolve() };
      running.set(key, r);
      r.done = run(key, job, makeTurns, prepared, r, agentModel, config, keys);
      return job;
    }
    },

    stop(scope, scopeId, jobId) {
      const job = found(scope, scopeId, jobId);
      const key = at(scope, scopeId);
      const r = running.get(key);
      if (job.status !== "running" || r?.id !== jobId) return live(key, job);
      running.delete(key);
      r.stop.abort(new Error("stopped"));
      repo.finish(jobId, { status: "stopped", reply: r.words, steps: r.steps, used: usedBy(r) });
      return found(scope, scopeId, jobId);
    },

    undo(scope, scopeId, jobId) {
      const job = found(scope, scopeId, jobId);
      if (job.status === "running") throw new DomainError("ai_busy");
      const changes = repo.changes(jobId);
      if (!changes.length || job.undone) throw new DomainError("nothing_to_undo");
      hostOf(scope).undo(scopeId, changes);
      repo.setUndone(jobId);
      return found(scope, scopeId, jobId);
    },

    waiting(scope, scopeId) {
      const p = repo.pendingProposal(scope, scopeId);
      const job = p && repo.job(scope, scopeId, p.jobId);
      return p && job ? { threadId: job.threadId, proposal: { id: p.id, status: p.status, places: p.places }, ...(job.source ? { source: job.source } : {}) } : undefined;
    },

    proposal(scope, scopeId, proposalId) {
      const proposal = repo.proposal(scope, scopeId, proposalId);
      if (!proposal) throw new DomainError("proposal_not_found");
      return proposal;
    },

    applyProposal(scope, scopeId, proposalId, pick) {
      const proposal = waiting(scope, scopeId, proposalId);
      const host = hostOf(scope);
      if (!host.apply) throw new DomainError("proposal_not_found");
      // picked on the proposal as it was read: a message added to it since, and the places are other ones now
      if (pick?.seen !== undefined && pick.seen !== proposal.updatedAt) throw new DomainError("proposal_changed");
      try {
        const done = host.apply(scopeId, proposal, (change, kept) => {
          repo.addChange(proposal.jobId, change);
          if (kept) repo.putProposal({ ...proposal, status: "applied", content: kept.content, places: kept.places, updatedAt: deps.now() });
          else repo.endProposal(proposal.id, "applied", deps.now());
        }, pick?.only);
        // none of its places picked: let go
        if (done === "nothing") repo.endProposal(proposal.id, "rejected", deps.now());
      } catch (err) {
        // what it was made on is no more: it never can be applied, and says so from now on
        if (err instanceof DomainError && err.code === "changed_since") repo.endProposal(proposal.id, "outdated", deps.now());
        throw err;
      }
      return found(scope, scopeId, proposal.jobId);
    },

    outside(scope, scopeId, source) {
      hostOf(scope).check(scopeId);
      const key = at(scope, scopeId);
      if (running.has(key)) throw new DomainError("ai_busy");
      const mine = (p: AgentProposalRecord | undefined) => p && repo.job(scope, scopeId, p.jobId)?.source === source;
      const waits = repo.pendingProposal(scope, scopeId);
      if (waits && !mine(waits)) throw new DomainError("proposal_waiting");
      return {
        jobId: waits?.jobId ?? "", keys: {}, record: () => { throw new Error("an outside write records nothing"); },
        proposals: {
          pending: () => repo.pendingProposal(scope, scopeId),
          put(proposal) {
            const was = repo.pendingProposal(scope, scopeId);
            const now = deps.now();
            let jobId = was?.jobId;
            if (!was) {
              // a new proposal is a new "message" of the source, on the thread its earlier ones are on
              const known = repo.threadOfSource(scope, scopeId, source);
              let thread = known ? repo.thread(scope, scopeId, known) : undefined;
              if (!thread) {
                thread = { id: deps.newId(), title: source, createdAt: now, updatedAt: now };
                repo.addThread(scope, scopeId, thread, agentKeepThreads(scope));
              }
              jobId = deps.newId();
              repo.addJob(scope, scopeId, { id: jobId, threadId: thread.id, createdAt: now, text: "", files: 0, status: "done", reply: "", steps: [], changes: [], source }, AGENT_KEEP_PER_THREAD);
            }
            repo.putProposal({ id: was?.id ?? deps.newId(), scope, scopeId, jobId: jobId!, status: "pending", createdAt: was?.createdAt ?? now, updatedAt: now, ...proposal });
          },
          outdate() {
            const was = repo.pendingProposal(scope, scopeId);
            if (was) repo.endProposal(was.id, "outdated", deps.now());
          },
          withdraw() {
            const was = repo.pendingProposal(scope, scopeId);
            if (was) repo.dropProposal(was.id);
          },
        },
      };
    },

    proposed(scope, scopeId) {
      const none = () => { throw new Error("read only"); };
      return {
        jobId: "", keys: {}, record: none,
        proposals: {
          pending: () => repo.pendingProposal(scope, scopeId),
          put: none, withdraw: none,
          outdate() {
            const was = repo.pendingProposal(scope, scopeId);
            if (was) repo.endProposal(was.id, "outdated", deps.now());
          },
        },
      };
    },

    waitingAll: () => repo.pendingProposals(),

    rejectProposal(scope, scopeId, proposalId) {
      const proposal = waiting(scope, scopeId, proposalId);
      repo.endProposal(proposal.id, "rejected", deps.now());
      return found(scope, scopeId, proposal.jobId);
    },

    stopAll() {
      for (const [key, r] of [...running]) {
        const [scope, ...rest] = key.split(":");
        this.stop(scope as AgentScope, rest.join(":"), r.id);
      }
    },

    async idle() {
      while (running.size) await Promise.all([...running.values()].map((r) => r.done));
    },
  };
}
