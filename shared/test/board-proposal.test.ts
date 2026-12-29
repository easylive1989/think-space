import { describe, expect, it } from "vitest";
import { boardChanges, changeLabel, declinedWith, withoutDeclined, type ElementInput } from "../src";

const el = (id: string, kind: ElementInput["kind"], text: string, data: unknown = {}): ElementInput => ({ id, kind, text, data });

describe("a board proposal's changes", () => {
  it("lists what is added, changed and removed, in that order, and leaves out what comes to nothing", () => {
    const changes = boardChanges({
      before: { gone: el("gone", "sticky", "舊的"), a: el("a", "node", "甲"), same: el("same", "node", "一樣"), n: null, moved: el("moved", "sticky", "搬", { x: 0 }) },
      after: { gone: null, a: el("a", "node", "甲甲"), same: el("same", "node", "一樣"), n: el("n", "node", "新的"), moved: el("moved", "sticky", "搬", { x: 9 }), never: null },
    });
    expect(changes).toEqual([
      { id: "n", change: "added", kind: "node", label: "新的" },
      { id: "a", change: "changed", kind: "node", label: "甲甲", was: "甲" },
      { id: "moved", change: "changed", kind: "sticky", label: "搬" },
      { id: "gone", change: "removed", kind: "sticky", label: "舊的" },
    ]);
  });

  it("says a link's ends in words where the proposal holds them", () => {
    const changes = boardChanges({
      before: { l: null, n: null },
      after: { n: el("n", "node", "檢查"), l: el("l", "link", "是", { from: "old", to: "n" }) },
    });
    expect(changes.find((c) => c.id === "l")).toEqual({ id: "l", change: "added", kind: "link", label: "是", ends: { from: "", to: "檢查" } });
  });

  it("labels an element by its first line, without mentions' ids, colours or escapes, cut when long", () => {
    expect(changeLabel({ text: "\n  看 [[abc|這篇]] 的{{red|重點}}\n第二行" })).toBe("看 這篇 的重點");
    expect(changeLabel({ text: "List\\[T\\]" })).toBe("List[T]");
    expect(changeLabel({ text: "字".repeat(100) })).toBe(`${"字".repeat(80)}…`);
    expect(changeLabel(null)).toBe("");
  });

  it("leaves out an element an arrow was only bound to", () => {
    const sticky = (boundElements: unknown[]) => ({ id: "s", kind: "sticky" as const, text: "想法", data: { type: "embeddable", boundElements } });
    const arrow = { id: "a", kind: "shape" as const, text: "", data: { type: "arrow" } };
    const changes = boardChanges({ before: { s: sticky([]), a: null }, after: { s: sticky([{ id: "a", type: "arrow" }]), a: arrow } });
    expect(changes.map((c) => c.id)).toEqual(["a"]);
  });
});

describe("leaving out some of a board proposal", () => {
  const node = (id: string, parent?: string) => el(id, "node", id, { type: "mind", parent: parent ?? null });
  const link = (id: string, from: string, to: string) => el(id, "link", "", { type: "flow", from, to });

  it("leaves out what points at a node that is not added after all", () => {
    const p = { before: { n: null, child: null, l: null, other: null }, after: { n: node("n", "root"), child: node("child", "n"), l: link("l", "a", "n"), other: node("other", "root") } };
    expect([...declinedWith(p, ["n"])].sort()).toEqual(["child", "l", "n"]);
    expect([...declinedWith(p, ["child"])]).toEqual(["child"]);
    expect([...declinedWith(p, ["nowhere"])]).toEqual([]);
  });

  it("puts a changed link back when the node it was moved onto is left out", () => {
    // 檢查 put on the line a → b: a → n (changed), n → b (added)
    const p = { before: { n: null, ab: link("ab", "a", "b"), nb: null }, after: { n: el("n", "node", "檢查", { type: "flow" }), ab: link("ab", "a", "n"), nb: link("nb", "n", "b") } };
    const out = declinedWith(p, ["n"]);
    expect([...out].sort()).toEqual(["ab", "n", "nb"]);
    expect(withoutDeclined(p, out).after).toEqual(p.before);
  });

  it("keeps a node whose link is kept", () => {
    const p = { before: { n: el("n", "node", "舊", { type: "flow" }), l: link("l", "a", "n") }, after: { n: null, l: null } };
    expect([...declinedWith(p, ["l"])].sort()).toEqual(["l", "n"]);
    expect([...declinedWith(p, ["n"])]).toEqual(["n"]);
  });

  it("leaves out another move when the moves kept would go round in a ring", () => {
    // b was under a; proposed: b under the root, a under b. Without b's move: a under b under a
    const p = { before: { a: node("a", "root"), b: node("b", "a") }, after: { a: node("a", "b"), b: node("b", "root") } };
    expect([...declinedWith(p, ["b"])].sort()).toEqual(["a", "b"]);
    expect([...declinedWith(p, ["a"])]).toEqual(["a"]);
    expect([...declinedWith(p, [])]).toEqual([]);
  });

  it("finds a ring that goes through a node the proposal does not touch", () => {
    // root ─ a ─ b ─ c; proposed: c under the root, a under c. Without c's move: a under c under b under a
    const p = { before: { a: node("a", "root"), c: node("c", "b") }, after: { a: node("a", "c"), c: node("c", "root") } };
    const board = [node("root"), node("a", "root"), node("b", "a"), node("c", "b")];
    expect([...declinedWith(p, ["c"], board)].sort()).toEqual(["a", "c"]);
    expect([...declinedWith(p, ["a"], board)]).toEqual(["a"]);
    expect([...declinedWith(p, [], board)]).toEqual([]);
  });

  // a free board: an arrow is bound to shapes at its ends, words are in a shape, and a shape lists what is bound to it
  const shape = (id: string, bound: string[] = [], more: Record<string, unknown> = {}) =>
    el(id, "shape", "", { type: "rectangle", boundElements: bound.map((b) => ({ id: b, type: "arrow" })), ...more });
  const arrow = (id: string, from: string, to: string) => el(id, "shape", "", { type: "arrow", startBinding: { elementId: from }, endBinding: { elementId: to } });
  const words = (id: string, inside: string) => el(id, "shape", "字", { type: "text", containerId: inside });

  it("leaves out with a free board's shape the arrow bound to it and the words in it", () => {
    const p = {
      before: { old: shape("old"), box: null, w: null, a: null, lone: null },
      after: { old: shape("old", ["a"]), box: shape("box", ["a", "w"]), w: words("w", "box"), a: arrow("a", "old", "box"), lone: shape("lone") },
    };
    expect([...declinedWith(p, ["box"])].sort()).toEqual(["a", "box", "w"]);
    expect([...declinedWith(p, ["a"])]).toEqual(["a"]);
    expect([...declinedWith(p, ["lone"])]).toEqual(["lone"]);
  });

  it("keeps a shape whose arrow, or whose words, stay after all", () => {
    const p = { before: { box: shape("box", ["a"]), a: arrow("a", "x", "box") }, after: { box: null, a: null } };
    expect([...declinedWith(p, ["a"])].sort()).toEqual(["a", "box"]);
    expect([...declinedWith(p, ["box"])]).toEqual(["box"]);
  });

  it("leaves an element out of a frame that is not added after all", () => {
    const p = { before: { f: null, in: shape("in") }, after: { f: el("f", "frame", "框", { type: "frame" }), in: shape("in", [], { frameId: "f" }) } };
    expect([...declinedWith(p, ["f"])].sort()).toEqual(["f", "in"]);
  });

  it("lists as bound to a shape only what is there after all", () => {
    const p = {
      before: { old: shape("old"), a: null, b: null, box: null },
      after: { old: shape("old", ["a", "b"]), a: arrow("a", "old", "box"), b: arrow("b", "old", "elsewhere"), box: shape("box", ["a"]) },
    };
    const kept = withoutDeclined(p, declinedWith(p, ["a"]));
    expect(kept.after.a).toBeNull();
    expect((kept.after.old!.data as { boundElements: unknown }).boundElements).toEqual([{ id: "b", type: "arrow" }]);
    expect((kept.after.box!.data as { boundElements: unknown }).boundElements).toEqual([]);
    // with both arrows left out the old shape is as the board has it: no change of it is left
    const none = withoutDeclined(p, declinedWith(p, ["a", "b"]));
    expect(none.after.old).toBe(p.before.old);
    expect(boardChanges(none).map((c) => c.id)).toEqual(["box"]);
  });

  it("lists again what stays bound because its deleting is left out", () => {
    const p = {
      before: { box: shape("box", ["a", "w"]), a: arrow("a", "box", "x"), w: words("w", "box") },
      after: { box: shape("box", []), a: null, w: null },
    };
    const kept = withoutDeclined(p, declinedWith(p, ["a"]));
    expect(kept.after.a).toBe(p.before.a);
    expect(kept.after.w).toBeNull();
    expect((kept.after.box!.data as { boundElements: unknown }).boundElements).toEqual([{ id: "a", type: "arrow" }]);
  });
  it("lists a new arrow on a shape whose own change is left out", () => {
    const p = {
      before: { box: shape("box", [], { backgroundColor: "white" }), a: null, far: null },
      after: { box: shape("box", ["a"], { backgroundColor: "red" }), a: arrow("a", "box", "far"), far: shape("far", ["a"]) },
    };
    const out = declinedWith(p, ["box"]);
    expect([...out]).toEqual(["box"]);
    const kept = withoutDeclined(p, out);
    expect(kept.after.a).toBe(p.after.a);
    expect(kept.after.box!.data).toEqual({ type: "rectangle", backgroundColor: "white", boundElements: [{ id: "a", type: "arrow" }] });
  });

  it("reads no list of what is bound as an empty one", () => {
    const bare = (bound: unknown) => el("box", "shape", "", { type: "rectangle", boundElements: bound });
    // (words deleted from a shape that had only them: the deleting left out, they are bound again)
    const gone = { before: { box: bare([{ id: "w", type: "text" }]), w: words("w", "box"), n: null }, after: { box: bare(null), w: null, n: shape("n") } };
    const back = withoutDeclined(gone, declinedWith(gone, ["w"]));
    expect(back.after.box).toBe(gone.before.box);
    expect(back.after.w).toBe(gone.before.w);
    // (an arrow not added onto a shape that had none: as the board has it, null and all)
    const added = { before: { box: bare(null), a: null }, after: { box: bare([{ id: "a", type: "arrow" }]), a: arrow("a", "box", "x") } };
    expect(withoutDeclined(added, declinedWith(added, ["a"])).after.box).toBe(added.before.box);
  });

  it("takes a shape and the words in it as one", () => {
    const moved = {
      before: { box: shape("box", ["w"], { x: 0 }), w: words("w", "box") },
      after: { box: shape("box", ["w"], { x: 300 }), w: el("w", "shape", "字", { type: "text", containerId: "box", x: 310 }) },
    };
    expect([...declinedWith(moved, ["box"])].sort()).toEqual(["box", "w"]);
    expect([...declinedWith(moved, ["w"])].sort()).toEqual(["box", "w"]);
    // (a shape's deleting left out: its words stay too)
    const gone = { before: { box: shape("box", ["w"]), w: words("w", "box") }, after: { box: null, w: null } };
    expect([...declinedWith(gone, ["box"])].sort()).toEqual(["box", "w"]);
  });

  it("takes a moved shape with the arrows drawn to where it would be", () => {
    const led = (id: string, x: number) => el(id, "shape", "", { type: "arrow", x, startBinding: { elementId: "box" }, endBinding: { elementId: "far" } });
    const p = {
      before: { box: shape("box", ["a"], { x: 0 }), a: led("a", 0), far: shape("far", ["a"]), n: null, tint: shape("tint") },
      after: {
        box: shape("box", ["a", "n"], { x: 300 }), a: led("a", 300), far: shape("far", ["a", "n"]), n: led("n", 300),
        tint: shape("tint", [], { backgroundColor: "red" }),
      },
    };
    // the move left out: the arrow is not led another way, and the new one drawn from there is not added
    expect([...declinedWith(p, ["box"])].sort()).toEqual(["a", "box", "n"]);
    // the arrow led back: the shape goes back, and so the new arrow
    expect([...declinedWith(p, ["a"])].sort()).toEqual(["a", "box", "n"]);
    // the new arrow alone can be left out
    expect([...declinedWith(p, ["n"])]).toEqual(["n"]);
    expect([...declinedWith(p, ["tint"])]).toEqual(["tint"]);
  });

  it("drops what is no longer bound to a shape, and keeps what the proposal does not touch", () => {
    // an arrow moved from one shape onto another; the move left out, it is on the first one again
    const p = {
      before: { one: shape("one", ["a", "else"]), two: shape("two"), a: arrow("a", "one", "x"), n: null },
      after: { one: shape("one", ["else"]), two: shape("two", ["a"]), a: arrow("a", "two", "x"), n: shape("n") },
    };
    const kept = withoutDeclined(p, declinedWith(p, ["a"]));
    expect(kept.after.one).toBe(p.before.one);
    expect(kept.after.two).toBe(p.before.two);
    expect(boardChanges(kept).map((c) => c.id)).toEqual(["n"]);
  });
});
