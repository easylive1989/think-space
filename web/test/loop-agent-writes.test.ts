import { describe, expect, it } from "vitest";
import type { AgentJob } from "@think/shared";
import { loopAgentPick, loopAgentWrites, loopAgentWriteText } from "../src/loopdiagram/agent-writes";

const job = (changes: { ids: string[]; added: string[] }[]): AgentJob => ({
  id: "j", threadId: "t", createdAt: 0, text: "", files: 0, status: "done", reply: "", steps: [],
  changes: changes.map((c, i) => ({ seq: i, kind: "space", targetId: "s", version: i + 1, ...c })),
});
/** what the diagram has now: variables, links and its chart element */
const here = { nodes: new Set(["v1", "v2", "v3"]), links: new Set(["l1", "l2"]), chart: "ch" };
const none = { nodes: [], links: [] };

describe("what AI 生成 wrote on a loop diagram", () => {
  it("tells the variables and links it added and changed that are here, its loops' names, and how many it deleted", () => {
    const w = loopAgentWrites(job([
      { ids: ["v1", "v2", "l1", "v9"], added: ["v2", "l1", "v9"] },
      { ids: ["v3", "ch", "gone"], added: [] },
      { ids: ["l2"], added: ["l2"] },
    ]), here);
    expect(w).toEqual({ added: { nodes: ["v2"], links: ["l1", "l2"] }, changed: { nodes: ["v1", "v3"], links: [] }, turned: true, deleted: 1 });
  });

  it("says it in a few words, a change of the chart being the loops' names", () => {
    expect(loopAgentWriteText({ added: { nodes: ["a", "b", "c"], links: ["x", "y", "z", "w"] }, changed: none, turned: false, deleted: 0 }))
      .toBe("AI 加了 3 個變數、4 條連線");
    expect(loopAgentWriteText({ added: none, changed: { nodes: [], links: ["x"] }, turned: true, deleted: 0 }))
      .toBe("AI 改了 1 條連線、迴路的名稱");
    expect(loopAgentWriteText({ added: { nodes: ["a"], links: [] }, changed: none, turned: false, deleted: 2 }))
      .toBe("AI 加了 1 個變數，刪了 2 個變數或連線");
    expect(loopAgentWriteText({ added: none, changed: none, turned: false, deleted: 0 })).toBe("AI 改了系統循環圖");
  });

  it("lists what to select: the variables it added, else the links it added, else what it changed", () => {
    expect(loopAgentPick({ added: { nodes: ["a"], links: ["x"] }, changed: none, turned: false, deleted: 0 })).toEqual(["a"]);
    expect(loopAgentPick({ added: { nodes: [], links: ["x"] }, changed: { nodes: ["b"], links: [] }, turned: false, deleted: 0 })).toEqual(["x"]);
    expect(loopAgentPick({ added: none, changed: none, turned: true, deleted: 0 })).toEqual([]);
  });
});
