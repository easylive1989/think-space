import type Database from "better-sqlite3";
import type { AgentFailure, AgentJob, AgentJobStatus, AgentProposalStatus, AgentScope, AgentThread } from "@think/shared";
import type { AgentChangeRecord, AgentProposalRecord, AgentRepository } from "../../domain/repositories";

interface ThreadRow { id: string; title: string; created_at: number; updated_at: number }
interface JobRow {
  id: string; thread_id: string; created_at: number; text: string; files: number; status: AgentJobStatus; reply: string;
  steps: string; limited: number; error: string | null; model: string | null; detail: string | null; undone: number; within: string | null; source: string | null; web_search: number;
  ended_at: number | null; asks: number | null; input_tokens: number | null; cached_tokens: number | null; output_tokens: number | null;
}
interface ChangeRow { job_id: string; seq: number; kind: AgentScope; target_id: string; before: string; after: number }
interface ProposalRow {
  id: string; scope: AgentScope; scope_id: string; job_id: string; status: AgentProposalStatus; base: number; content: string;
  places: number; created_at: number; updated_at: number;
}

const JOB_COLUMNS = "id, thread_id, created_at, text, files, status, reply, steps, limited, error, model, detail, undone, within, source, web_search, ended_at, asks, input_tokens, cached_tokens, output_tokens";
const toThread = (r: ThreadRow): AgentThread => ({ id: r.id, title: r.title, createdAt: r.created_at, updatedAt: r.updated_at });
const PROPOSAL_COLUMNS = "id, scope, scope_id, job_id, status, base, content, places, created_at, updated_at";
const toProposal = (r: ProposalRow): AgentProposalRecord => ({
  id: r.id, scope: r.scope, scopeId: r.scope_id, jobId: r.job_id, status: r.status, base: r.base, content: JSON.parse(r.content),
  places: r.places, createdAt: r.created_at, updatedAt: r.updated_at,
});
const toChange = (r: ChangeRow): AgentChangeRecord => ({ seq: r.seq, kind: r.kind, targetId: r.target_id, before: JSON.parse(r.before), version: r.after });

/** a whiteboard's change says which elements it wrote, and which of them it added (its snapshot is by element id) */
const toChangeView = (c: ChangeRow) => {
  const elements = c.kind === "space" ? (JSON.parse(c.before) as { elements?: Record<string, unknown> }).elements : undefined;
  return {
    seq: c.seq, kind: c.kind, targetId: c.target_id, version: c.after,
    ...(elements ? { ids: Object.keys(elements), added: Object.keys(elements).filter((id) => elements[id] === null) } : {}),
  };
};

/** AI 生成's threads, messages, what the messages wrote and what they propose, in SQLite (schema v46; v50 the scope 問 AI was asked within; v51 proposals; v64 搜尋網路; v67 what a message used) */
export function createSqliteAgentRepository(db: Database.Database): AgentRepository {
  const threads = db.prepare<[string, string], ThreadRow>(
    "SELECT id, title, created_at, updated_at FROM agent_threads WHERE scope = ? AND scope_id = ? ORDER BY updated_at DESC, rowid DESC");
  const allThreads = db.prepare<[number], ThreadRow & { scope: AgentScope; scope_id: string }>(
    "SELECT id, scope, scope_id, title, created_at, updated_at FROM agent_threads ORDER BY updated_at DESC, rowid DESC LIMIT ?");
  const thread = db.prepare<[string, string, string], ThreadRow>(
    "SELECT id, title, created_at, updated_at FROM agent_threads WHERE scope = ? AND scope_id = ? AND id = ?");
  const insertThread = db.prepare("INSERT INTO agent_threads (id, scope, scope_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)");
  const oldThreads = db.prepare<[string, string, number], { id: string }>(`SELECT id FROM agent_threads WHERE scope = ? AND scope_id = ?
    AND id NOT IN (SELECT thread_id FROM agent_jobs WHERE status = 'running')
    AND id NOT IN (SELECT thread_id FROM todos WHERE state = 'open' AND thread_id IS NOT NULL)
    ORDER BY updated_at DESC, rowid DESC LIMIT -1 OFFSET ?`);
  const touch = db.prepare("UPDATE agent_threads SET updated_at = ? WHERE id = ?");
  const dropChangesOfThread = db.prepare("DELETE FROM agent_changes WHERE job_id IN (SELECT id FROM agent_jobs WHERE thread_id = ?)");
  const dropProposalsOfThread = db.prepare("DELETE FROM agent_proposals WHERE job_id IN (SELECT id FROM agent_jobs WHERE thread_id = ?)");
  const dropProposals = db.prepare("DELETE FROM agent_proposals WHERE job_id = ?");
  const proposalOfJob = db.prepare<[string], { id: string; status: AgentProposalStatus; places: number; declined: number | null }>(
    "SELECT id, status, places, json_extract(content, '$.declined') AS declined FROM agent_proposals WHERE job_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT 1");
  const pendingProposal = db.prepare<[string, string], ProposalRow>(
    `SELECT ${PROPOSAL_COLUMNS} FROM agent_proposals WHERE scope = ? AND scope_id = ? AND status = 'pending'`);
  const proposal = db.prepare<[string, string, string], ProposalRow>(
    `SELECT ${PROPOSAL_COLUMNS} FROM agent_proposals WHERE scope = ? AND scope_id = ? AND id = ?`);
  const putProposal = db.prepare(`INSERT INTO agent_proposals (${PROPOSAL_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET job_id = excluded.job_id, status = excluded.status, base = excluded.base, content = excluded.content,
      places = excluded.places, updated_at = excluded.updated_at`);
  const endProposal = db.prepare("UPDATE agent_proposals SET status = ?, updated_at = ? WHERE id = ? AND status = 'pending'");
  const dropProposal = db.prepare("DELETE FROM agent_proposals WHERE id = ?");
  const dropJobsOfThread = db.prepare("DELETE FROM agent_jobs WHERE thread_id = ?");
  const dropThread = db.prepare("DELETE FROM agent_threads WHERE id = ?");
  const jobs = db.prepare<[string], JobRow>(`SELECT ${JOB_COLUMNS} FROM agent_jobs WHERE thread_id = ? ORDER BY seq`);
  const job = db.prepare<[string, string, string], JobRow>(`SELECT ${JOB_COLUMNS} FROM agent_jobs WHERE scope = ? AND scope_id = ? AND id = ?`);
  const nextSeq = db.prepare<[], { seq: number }>("SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM agent_jobs");
  const insertJob = db.prepare(`INSERT INTO agent_jobs (id, thread_id, scope, scope_id, created_at, seq, text, files, status, reply, within, source, web_search, model)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const threadOfSource = db.prepare<[string, string, string], { thread_id: string }>(
    "SELECT thread_id FROM agent_jobs WHERE scope = ? AND scope_id = ? AND source = ? ORDER BY seq DESC LIMIT 1");
  const pendingProposals = db.prepare<[], ProposalRow & { source: string | null }>(
    `SELECT ${PROPOSAL_COLUMNS.split(", ").map((c) => `p.${c}`).join(", ")}, j.source AS source
     FROM agent_proposals p LEFT JOIN agent_jobs j ON j.id = p.job_id WHERE p.status = 'pending' ORDER BY p.updated_at DESC, p.rowid DESC`);
  const oldJobs = db.prepare<[string, string, number], { id: string }>(`SELECT id FROM agent_jobs WHERE thread_id = ? AND status <> 'running'
    AND seq NOT IN (SELECT seq FROM agent_jobs WHERE thread_id = ? ORDER BY seq DESC LIMIT ?)`);
  const dropChanges = db.prepare("DELETE FROM agent_changes WHERE job_id = ?");
  const dropJob = db.prepare("DELETE FROM agent_jobs WHERE id = ?");
  const finish = db.prepare(`UPDATE agent_jobs SET status = ?, reply = ?, steps = ?, limited = ?, error = ?, detail = ?,
    ended_at = ?, asks = ?, input_tokens = ?, cached_tokens = ?, output_tokens = ?
    WHERE id = ? AND status = 'running'`);
  const changes = db.prepare<[string], ChangeRow>("SELECT job_id, seq, kind, target_id, before, after FROM agent_changes WHERE job_id = ? ORDER BY seq");
  const nextChange = db.prepare<[string], { seq: number }>("SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM agent_changes WHERE job_id = ?");
  const insertChange = db.prepare("INSERT INTO agent_changes (job_id, seq, kind, target_id, before, after) VALUES (?, ?, ?, ?, ?, ?)");
  const undone = db.prepare("UPDATE agent_jobs SET undone = 1 WHERE id = ?");
  const failRunning = db.prepare("UPDATE agent_jobs SET status = 'failed', error = 'interrupted' WHERE status = 'running'");

  const usedOf = (r: JobRow): Pick<AgentJob, "used"> => (r.ended_at === null || r.asks === null ? {} : { used: {
    ms: r.ended_at - r.created_at, asks: r.asks,
    ...(r.input_tokens === null ? {} : { tokens: { input: r.input_tokens, cached: r.cached_tokens ?? 0, output: r.output_tokens ?? 0 } }),
  } });

  const toJob = (r: JobRow): AgentJob => ({
    id: r.id, threadId: r.thread_id, createdAt: r.created_at, text: r.text, files: r.files, status: r.status, reply: r.reply,
    steps: JSON.parse(r.steps), changes: changes.all(r.id).map(toChangeView),
    ...(r.limited ? { limited: true } : {}), ...(r.error ? { error: r.error as AgentFailure } : {}),
    ...(r.model ? { model: r.model } : {}), ...(r.detail ? { detail: r.detail } : {}), ...(r.undone ? { undone: true } : {}), ...usedOf(r),
    ...(r.within ? { within: JSON.parse(r.within) } : {}), ...(r.source ? { source: r.source } : {}), ...(r.web_search ? { webSearch: true as const } : {}),
    ...((p) => (p ? { proposal: { id: p.id, status: p.status, places: p.places, ...(p.declined ? { declined: p.declined } : {}) } } : {}))(proposalOfJob.get(r.id)),
  });
  const deleteThread = (id: string) => {
    dropProposalsOfThread.run(id);
    dropChangesOfThread.run(id);
    dropJobsOfThread.run(id);
    dropThread.run(id);
  };

  return {
    threads: (scope, scopeId) => threads.all(scope, scopeId).map(toThread),
    allThreads: (limit) => allThreads.all(limit).map((r) => ({ scope: r.scope, scopeId: r.scope_id, thread: toThread(r) })),
    thread: (scope, scopeId, id) => {
      const r = thread.get(scope, scopeId, id);
      return r && toThread(r);
    },
    addThread(scope, scopeId, t, keep) {
      db.transaction(() => {
        insertThread.run(t.id, scope, scopeId, t.title, t.createdAt, t.updatedAt);
        for (const old of oldThreads.all(scope, scopeId, keep)) deleteThread(old.id);
      })();
    },
    deleteThread: (id) => db.transaction(() => deleteThread(id))(),
    jobs: (threadId) => jobs.all(threadId).map(toJob),
    job: (scope, scopeId, id) => {
      const r = job.get(scope, scopeId, id);
      return r && toJob(r);
    },
    addJob(scope, scopeId, j, keep) {
      db.transaction(() => {
        insertJob.run(j.id, j.threadId, scope, scopeId, j.createdAt, nextSeq.get()!.seq, j.text, j.files, j.status, j.reply,
          j.within ? JSON.stringify(j.within) : null, j.source ?? null, j.webSearch ? 1 : 0, j.model ?? null);
        touch.run(j.createdAt, j.threadId);
        for (const old of oldJobs.all(j.threadId, j.threadId, keep)) {
          dropProposals.run(old.id);
          dropChanges.run(old.id);
          dropJob.run(old.id);
        }
      })();
    },
    finish: (id, end) => finish.run(
      end.status, end.reply, JSON.stringify(end.steps), end.limited ? 1 : 0, end.error ?? null, end.detail ?? null,
      end.used?.endedAt ?? null, end.used?.asks ?? null, end.used?.tokens?.input ?? null, end.used?.tokens?.cached ?? null, end.used?.tokens?.output ?? null, id,
    ).changes > 0,
    addChange(jobId, c) {
      insertChange.run(jobId, nextChange.get(jobId)!.seq, c.kind, c.targetId, JSON.stringify(c.before), c.version);
    },
    changes: (jobId) => changes.all(jobId).map(toChange),
    setUndone: (id) => void undone.run(id),
    failRunning: () => void failRunning.run(),
    threadOfSource: (scope, scopeId, source) => threadOfSource.get(scope, scopeId, source)?.thread_id,
    pendingProposals: () => pendingProposals.all().map((r) => ({ ...toProposal(r), ...(r.source ? { source: r.source } : {}) })),
    pendingProposal: (scope, scopeId) => {
      const r = pendingProposal.get(scope, scopeId);
      return r && toProposal(r);
    },
    proposal: (scope, scopeId, id) => {
      const r = proposal.get(scope, scopeId, id);
      return r && toProposal(r);
    },
    putProposal: (p) => void putProposal.run(p.id, p.scope, p.scopeId, p.jobId, p.status, p.base, JSON.stringify(p.content), p.places, p.createdAt, p.updatedAt),
    endProposal: (id, status, now) => void endProposal.run(status, now, id),
    dropProposal: (id) => void dropProposal.run(id),
  };
}
