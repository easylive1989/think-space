import { describe, expect, it } from "vitest";
import type { AgentJob } from "@think/shared";
import { agentTurnsOf, pickResent, threadTitle } from "../../src/domain/agent-job";
import { AGENT_RESEND_BYTES_MAX } from "../../src/domain/resent-files";

const job = (over: Partial<AgentJob>): AgentJob => ({
  id: "j", threadId: "t", createdAt: 1, text: "問", files: 0, status: "done", reply: "答", steps: [], changes: [], ...over,
});

describe("AI 生成's turns", () => {
  it("tells the model what each message did, and ends with the new one", () => {
    expect(agentTurnsOf([
      job({ id: "改標題", text: "改標題", reply: "改好了", changes: [{ seq: 1, kind: "article", targetId: "a", version: 2 }], undone: true }),
      job({ id: "再改", text: "再改", reply: "", status: "stopped" }),
      job({ id: "壞了", text: "壞了", status: "failed" }),
      job({ text: "跑著", status: "running" }),
    ], "新的")).toEqual([
      { role: "user", text: "改標題", jobs: ["改標題"] },
      { role: "assistant", text: "改好了\n（這則改了 1 次，後來使用者復原了）" },
      { role: "user", text: "再改", jobs: ["再改"] },
      { role: "assistant", text: "（使用者按了停止）" },
      { role: "user", text: "壞了", jobs: ["壞了"] },
      { role: "assistant", text: "（這則失敗了）" },
      { role: "user", text: "新的" },
    ]);
  });

  it("keeps which messages an owner's turn is, merged ones too", () => {
    expect(agentTurnsOf([
      job({ id: "a", text: "第一", reply: "", status: "failed" }),
      job({ id: "b", text: "第二", reply: "好" }),
    ], "新的").map((t) => t.jobs)).toEqual([["a"], undefined, ["b"], undefined, undefined]);
    expect(agentTurnsOf([
      job({ id: "a", text: "第一", reply: "" }),
      job({ id: "b", text: "第二", reply: "好" }),
    ], "新的")[0]).toEqual({ role: "user", text: "第一\n\n第二", jobs: ["a", "b"] });
  });

  it("sends a thread's earlier files again, the newest first, while they fit", () => {
    const f = (id: string, bytes = 1) => ({ id, bytes });
    expect(pickResent([[f("a"), f("b")], [f("c")]], { count: 0, bytes: 0 })).toEqual({ sent: new Set(["a", "b", "c"]), left: [] });
    // 20 files at most with the new message's
    const many = Array.from({ length: 12 }, (_, i) => f(`x${i}`));
    const picked = pickResent([many.slice(0, 6), many.slice(6)], { count: 10, bytes: 0 });
    expect([...picked.sent].sort()).toEqual(["x10", "x11", "x2", "x3", "x4", "x5", "x6", "x7", "x8", "x9"].sort());
    expect(picked.left).toEqual(["x0", "x1"]);
    // the bytes too: a big old one is left out, a smaller older one still goes
    const big = pickResent([[f("old", 5)], [f("huge", AGENT_RESEND_BYTES_MAX)], [f("new", 5)]], { count: 1, bytes: 10 });
    expect([...big.sent]).toEqual(["new", "old"]);
    expect(big.left).toEqual(["huge"]);
    // a new message over a limit by itself takes none along, and every one is named
    expect(pickResent([[f("a")], [f("b")]], { count: 21, bytes: 0 })).toEqual({ sent: new Set(), left: ["a", "b"] });
  });

  it("titles a thread with the first words, on one line", () => {
    expect(threadTitle("  幫我\n改   這篇 ")).toBe("幫我 改 這篇");
    expect(threadTitle("一".repeat(40))).toBe(`${"一".repeat(30)}…`);
  });
});
