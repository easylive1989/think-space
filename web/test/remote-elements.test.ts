import { describe, it, expect } from "vitest";
import type { ElementRecord } from "@think/shared";
import { fromRecord } from "../src/canvas/element-mapping";
import { remoteElementUpdate } from "../src/canvas/remote-elements";

const sticky = (id: string, text: string, patch: Record<string, unknown> = {}, version = 3, index = "a0"): ElementRecord => ({
  id, spaceId: "s1", kind: "sticky", text, version, updatedAt: 1,
  data: {
    id, type: "embeddable", x: 10, y: 20, width: 200, height: 200, version: 7, versionNonce: 1, isDeleted: false, index,
    link: `thinkspace://card/${id}`, backgroundColor: "#fff3a3", customData: { kind: "sticky" }, ...patch,
  },
});
const rect = (id: string, version = 3, index = "a5"): ElementRecord => ({
  id, spaceId: "s1", kind: "shape", text: "", version, updatedAt: 1,
  data: { id, type: "rectangle", x: 0, y: 0, width: 100, height: 60, version: 2, versionNonce: 1, isDeleted: false, index, strokeColor: "#1e1e1e", backgroundColor: "transparent" },
});
const here = (o: { busy?: string[]; stuck?: string[]; known?: Record<string, number> } = {}) => ({
  busy: (id: string) => (o.busy ?? []).includes(id),
  stuck: (id: string) => (o.stuck ?? []).includes(id),
  knownVersion: (id: string) => (o.known ?? {})[id] ?? 2,
});

describe("remoteElementUpdate", () => {
  it("puts what the server added before an element deleted here at the same index", () => {
    // (the server picks an index after its live elements; one deleted here may still have it, and Excalidraw renumbers
    // the later of the two: the deleted one, so what the server wrote is not this tab's change to save back)
    const deleted = { ...fromRecord(sticky("a", "刪掉的", {}, 2, "a1")), isDeleted: true };
    const kept = fromRecord(sticky("k", "留著", {}, 2, "a0"));
    const { elements } = remoteElementUpdate([kept, deleted], ["z"], [sticky("z", "新加的", {}, 1, "a1")], here());
    expect(elements.map((e) => e.id)).toEqual(["k", "z", "a"]);
  });

  it("adds, changes and deletes what the server wrote, in z-order, and counts them as saved", () => {
    const a = fromRecord(sticky("a", "舊的", {}, 2, "a1"));
    const gone = fromRecord(sticky("g", "會被刪", {}, 2, "a2"));
    const other = fromRecord(sticky("o", "沒動", {}, 2, "a9"));
    const { elements, added, adopt, waiting, counts } = remoteElementUpdate(
      [a, gone, other], ["a", "g", "n"], [sticky("a", "新的", { x: 300 }, 4, "a1"), rect("n", 1, "a3")], here({ known: { n: undefined as unknown as number } }),
    );
    expect(counts).toEqual({ added: 1, changed: 1, deleted: 1 });
    expect(elements.map((e) => e.id)).toEqual(["a", "g", "n", "o"]);
    const next = elements[0] as any;
    expect(next).toMatchObject({ x: 300, customData: { text: "新的" } });
    expect(next.version).toBeGreaterThan(a.version);
    expect(elements[1]!.isDeleted).toBe(true);
    expect(elements[3]).toBe(other);
    expect(added.map((e) => e.id)).toEqual(["n"]);
    expect(adopt.map((x) => [x.el.id, x.serverVersion])).toEqual([["a", 4], ["g", 2], ["n", 1]]);
    expect(waiting).toEqual([]);
  });

  it("waits with an element busy here, and leaves a stuck one alone without waiting", () => {
    const busy = fromRecord(sticky("b", "正在改"));
    const stuck = fromRecord(sticky("s", "卡住"));
    const { elements, adopt, waiting, counts } = remoteElementUpdate([busy, stuck], ["b", "s"], [sticky("b", "遠端"), sticky("s", "遠端")], here({ busy: ["b", "s"], stuck: ["s"] }));
    expect(elements).toEqual([busy, stuck]);
    expect(adopt).toEqual([]);
    expect(waiting).toEqual(["b"]);
    expect(counts).toEqual({ added: 0, changed: 0, deleted: 0 });
  });

  it("leaves one this tab already has at that version (its own save answered first), and one deleted on both sides", () => {
    const mine = fromRecord(sticky("a", "我的", {}, 5));
    const done = { ...fromRecord(sticky("d", "x")), isDeleted: true } as any;
    const { elements, adopt, counts } = remoteElementUpdate([mine, done], ["a", "d"], [sticky("a", "舊的", {}, 5)], here({ known: { a: 5 } }));
    expect(elements).toEqual([mine, done]);
    expect(adopt).toEqual([]);
    expect(counts).toEqual({ added: 0, changed: 0, deleted: 0 });
  });

  it("brings back one deleted here that the server has again (undone), and ignores records it did not ask for", () => {
    const was = { ...fromRecord(sticky("a", "回來")), isDeleted: true, version: 9 } as any;
    const { elements, counts } = remoteElementUpdate([was], ["a"], [sticky("a", "回來", {}, 6), sticky("x", "沒問")], here());
    expect(counts).toEqual({ added: 1, changed: 0, deleted: 0 });
    expect(elements).toHaveLength(1);
    expect(elements[0]!.isDeleted).toBe(false);
    expect(elements[0]!.version).toBe(10);
  });
});
