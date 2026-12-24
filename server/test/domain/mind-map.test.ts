import { describe, expect, it } from "vitest";
import { buildMindNode, buildCard, type ElementInput } from "@think/shared";
import { checkBoardKind, fitsBoard } from "../../src/domain/board-kind";
import { checkMindSave } from "../../src/domain/mind-map";
import { DomainError } from "../../src/domain/errors";

const node = (id: string, parent: string | null, order = "a1") => buildMindNode({ id, text: id, parent, order });
const sticky = (): ElementInput => buildCard({ kind: "sticky", text: "x", x: 0, y: 0, index: "a0" });
const code = (f: () => void) => {
  try {
    f();
  } catch (err) {
    return err instanceof DomainError ? err.code : String(err);
  }
  return undefined;
};

describe("fitsBoard", () => {
  it("lets a free board hold Excalidraw's kinds and a mind map only its nodes", () => {
    expect(fitsBoard(undefined, sticky())).toBe(true);
    expect(fitsBoard(undefined, node("n", "r"))).toBe(false);
    expect(fitsBoard("mindmap", node("n", "r"))).toBe(true);
    expect(fitsBoard("mindmap", sticky())).toBe(false);
  });

  it("refuses a batch with anything a board does not hold", () => {
    expect(code(() => checkBoardKind("mindmap", { upserts: [node("n", "r"), sticky()], deletes: [] }))).toBe("wrong_board_kind");
    expect(code(() => checkBoardKind(undefined, { upserts: [node("n", "r")], deletes: [] }))).toBe("wrong_board_kind");
    expect(code(() => checkBoardKind("mindmap", { upserts: [node("n", "r")], deletes: ["anything"] }))).toBeUndefined();
  });
});

describe("checkMindSave", () => {
  it("takes new nodes, moves and edits, the centre's words too", () => {
    expect(code(() => checkMindSave(["r"], { upserts: [node("a", "r"), node("b", "a"), node("r", null)], deletes: ["a"] }))).toBeUndefined();
  });

  it("never lets the centre go, nor hang from another node", () => {
    expect(code(() => checkMindSave(["r"], { upserts: [], deletes: ["r"] }))).toBe("invalid_mind_map");
    expect(code(() => checkMindSave(["r"], { upserts: [node("r", "a")], deletes: [] }))).toBe("invalid_mind_map");
  });

  it("never makes a second centre", () => {
    expect(code(() => checkMindSave(["r"], { upserts: [node("x", null)], deletes: [] }))).toBe("invalid_mind_map");
  });

  it("makes one centre for a map that has none", () => {
    expect(code(() => checkMindSave([], { upserts: [node("x", null)], deletes: [] }))).toBeUndefined();
    expect(code(() => checkMindSave([], { upserts: [node("x", null), node("y", null)], deletes: [] }))).toBe("invalid_mind_map");
  });
});
