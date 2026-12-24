import { describe, expect, it } from "vitest";
import { buildCard, buildLoopChart, buildLoopLink, buildLoopNode, buildMindNode } from "@think/shared";
import { checkBoardKind, fitsBoard } from "../../src/domain/board-kind";
import { DomainError } from "../../src/domain/errors";
import { checkLoopSave } from "../../src/domain/loop-diagram";

const v = (id: string) => buildLoopNode({ id, text: id, order: "a1" });
const link = (id: string) => buildLoopLink({ id, from: "a", to: "b", order: "a2", sign: "-" });
const code = (f: () => void) => {
  try {
    f();
  } catch (err) {
    return err instanceof DomainError ? err.code : String(err);
  }
  return undefined;
};

describe("a causal loop diagram's elements on boards", () => {
  it("are what a causal loop diagram holds, and nothing else is; no other board holds them", () => {
    const sticky = buildCard({ kind: "sticky", text: "x", x: 0, y: 0, index: "a0" });
    for (const el of [v("n"), link("l"), buildLoopChart({ id: "c" })]) {
      expect(fitsBoard("loops", el)).toBe(true);
      expect(fitsBoard(undefined, el)).toBe(false);
      expect(fitsBoard("mindmap", el)).toBe(false);
    }
    for (const el of [sticky, buildMindNode({ text: "x", parent: "r", order: "a0" })]) {
      expect(fitsBoard("loops", el)).toBe(false);
    }
    expect(code(() => checkBoardKind("loops", { upserts: [v("n"), sticky], deletes: [] }))).toBe("wrong_board_kind");
  });
});

describe("checkLoopSave", () => {
  it("takes variables and links, added, changed and deleted, and the chart changed", () => {
    expect(code(() => checkLoopSave(["c"], { upserts: [v("a"), link("l"), buildLoopChart({ id: "c", loops: { l: { name: "R" } } })], deletes: ["x"] }))).toBeUndefined();
  });

  it("never lets the chart go, nor a second one in, nor the chart become a variable; one lost from old data may come back", () => {
    expect(code(() => checkLoopSave(["c"], { upserts: [], deletes: ["c"] }))).toBe("invalid_loop_diagram");
    expect(code(() => checkLoopSave(["c"], { upserts: [buildLoopChart({ id: "d" })], deletes: [] }))).toBe("invalid_loop_diagram");
    expect(code(() => checkLoopSave(["c"], { upserts: [v("c")], deletes: [] }))).toBe("invalid_loop_diagram");
    expect(code(() => checkLoopSave([], { upserts: [buildLoopChart({ id: "d" })], deletes: [] }))).toBeUndefined();
    expect(code(() => checkLoopSave([], { upserts: [buildLoopChart({ id: "d" }), buildLoopChart({ id: "e" })], deletes: [] }))).toBe("invalid_loop_diagram");
  });
});
