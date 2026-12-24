import { AGENT_MAX_MESSAGE, AGENT_TITLE_MAX, ASSISTANT_MAX_TURNS, mentionsAsNames, type AgentJob } from "@think/shared";

/**
 * AI 生成's messages (docs/superpowers/specs/2026-11-25-ai-agent-design.md 1.3): what a thread's earlier messages
 * tell the model. The tools' inputs and results are not kept: a message reads what is there now with its tools.
 */

/** a whole message takes no longer than this (a picture alone may take three minutes) */
export const AGENT_LIMIT_MS = 10 * 60_000;
/** an account's messages that run at once: more would only spend the owner's quota faster */
export const AGENT_JOBS_AT_ONCE = 2;

/** jobs: an owner's turn's messages (what they attached goes along with the turn again) */
export interface SaidTurn { role: "user" | "assistant"; text: string; jobs?: string[] }

/** what became of what a message proposed, in words (the next message's model knows whether it was written) */
function proposalLine(job: AgentJob): string {
  const p = job.proposal;
  if (!p) return "";
  if (p.status === "pending") return `（這則提議了 ${p.places} 處修改，使用者還沒套用：內容還沒有改）`;
  if (p.status === "rejected") return "（這則提議的修改，使用者拒絕了：沒有套用）";
  if (p.status === "outdated") return "（這則提議的修改沒有套用：之後內容被改過了）";
  if (p.declined) return `（這則提議的修改，使用者套用了其中 ${p.places} 處，拒絕了 ${p.declined} 處${job.undone ? "，後來又復原了" : ""}）`;
  return `（這則提議的修改，使用者套用了${job.undone ? "，後來又復原了" : ""}）`;
}

/** what the agent did in a message, in words, after its reply (改了文章 2 次，後來復原了) */
function didLine(job: AgentJob): string {
  const wrote = job.proposal ? 0 : job.changes.length;
  const parts = [
    proposalLine(job),
    wrote ? `（這則改了 ${wrote} 次${job.undone ? "，後來使用者復原了" : ""}）` : "",
    job.status === "stopped" ? "（使用者按了停止）" : "",
    job.limited ? "（步數用完，停在一半）" : "",
  ];
  return parts.filter(Boolean).join("");
}

/** the thread's earlier messages with words in them, ending with the new one: the newest turns, the owner's first */
export function agentTurnsOf(jobs: readonly AgentJob[], message: string): SaidTurn[] {
  const said = jobs.flatMap((j): SaidTurn[] => {
    // (a proposal from outside the site is no turn of this conversation)
    if (j.status === "running" || j.source) return [];
    const turns: SaidTurn[] = [{ role: "user", text: j.text, jobs: [j.id] }];
    const reply = [j.status === "failed" ? "（這則失敗了）" : j.reply, didLine(j)].filter((t) => t.trim()).join("\n");
    if (reply.trim()) turns.push({ role: "assistant", text: reply });
    return turns;
  });
  const merged: SaidTurn[] = [];
  for (const t of [...said, { role: "user" as const, text: message }]) {
    if (!t.text.trim()) continue;
    const last = merged.at(-1);
    if (last?.role === t.role) {
      last.text = `${last.text}\n\n${t.text}`;
      if (t.jobs) last.jobs = [...(last.jobs ?? []), ...t.jobs];
    } else merged.push({ ...t });
  }
  const latest = merged.slice(-ASSISTANT_MAX_TURNS);
  while (latest.length > 1 && latest[0]!.role === "assistant") latest.shift();
  return latest.map((t) => (t.text.length > AGENT_MAX_MESSAGE ? { ...t, text: t.text.slice(-AGENT_MAX_MESSAGE) } : t));
}

/** a thread's title: the first message's first words, on one line (a mention by its name) */
export function threadTitle(text: string): string {
  const line = mentionsAsNames(text).replace(/\s+/g, " ").trim();
  return [...line].length > AGENT_TITLE_MAX ? `${[...line].slice(0, AGENT_TITLE_MAX).join("")}…` : line;
}

/** the files of a thread's earlier messages sent again with a new one, at most (a provider takes some 30 MB a request) */
const AGENT_RESEND_FILES_MAX = 20;
export const AGENT_RESEND_BYTES_MAX = 20_000_000;

/**
 * which of a thread's earlier attachments go along with a new message (its own go always): the newest first, while
 * they come to AGENT_RESEND_FILES_MAX files and AGENT_RESEND_BYTES_MAX bytes with the new message's. `earlier`: the
 * earlier turns' files, oldest turn first, each turn's in the order attached. The rest are left out (and named).
 */
export function pickResent(
  earlier: readonly (readonly { id: string; bytes: number }[])[], now: { count: number; bytes: number },
): { sent: Set<string>; left: string[] } {
  const sent = new Set<string>();
  const left: string[] = [];
  let count = now.count;
  let bytes = now.bytes;
  for (const files of [...earlier].reverse()) {
    for (const f of [...files].reverse()) {
      if (count + 1 <= AGENT_RESEND_FILES_MAX && bytes + f.bytes <= AGENT_RESEND_BYTES_MAX) {
        sent.add(f.id);
        count++;
        bytes += f.bytes;
      } else left.push(f.id);
    }
  }
  return { sent, left: left.reverse() };
}
