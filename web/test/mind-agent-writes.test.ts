import { describe, expect, it } from "vitest";
import type { AgentJob } from "@think/shared";
import { agentWrites, agentWriteText } from "../src/mindmap/agent-writes";

const job = (changes: { ids: string[]; added: string[] }[]): AgentJob => ({
  id: "j", threadId: "t", createdAt: 0, text: "", files: 0, status: "done", reply: "", steps: [],
  changes: changes.map((c, i) => ({ seq: i, kind: "space", targetId: "s", version: i + 1, ...c })),
});

describe("what AI 生成 wrote on a mind map", () => {
  it("tells the nodes it added and changed that are here, in the order written, and how many it deleted", () => {
    const here = new Set(["a", "c", "x", "y"]);
    const w = agentWrites(job([
      { ids: ["p", "a", "b", "c"], added: ["a", "b", "c"] },
      { ids: ["x", "y", "a"], added: [] },
      { ids: ["b", "gone", "z"], added: ["z"] },
    ]), (id) => here.has(id));
    expect(w).toEqual({ added: ["a", "c"], changed: ["x", "y"], deleted: 2 });
    expect(w.added).not.toContain("b");
  });

  it("says it in a few words", () => {
    expect(agentWriteText({ added: ["a", "b"], changed: [], deleted: 0 })).toBe("AI 加了 2 個節點");
    expect(agentWriteText({ added: ["a"], changed: ["b"], deleted: 3 })).toBe("AI 加了 1 個、改了 1 個、刪了 3 個節點");
    expect(agentWriteText({ added: [], changed: [], deleted: 0 })).toBe("AI 改了節點");
  });
});
