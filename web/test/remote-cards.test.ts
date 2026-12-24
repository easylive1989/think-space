import { describe, it, expect } from "vitest";
import type { ElementRecord } from "@think/shared";
import { fromRecord, toInput } from "../src/canvas/element-mapping";
import { remoteCardUpdate } from "../src/canvas/remote-cards";

const record = (id: string, text: string, patch: Record<string, unknown> = {}, version = 3): ElementRecord => ({
  id, spaceId: "s1", kind: "sticky", text, version, updatedAt: 1, cardId: "c",
  data: {
    id, type: "embeddable", x: 10, y: 20, width: 200, height: 200, version: 7, versionNonce: 1, isDeleted: false, index: "a0",
    link: `thinkspace://card/${id}`, backgroundColor: "#fff3a3", customData: { kind: "sticky" }, ...patch,
  },
});
/** this tab knows every card at the server's version 2, and nothing is busy */
const here = (o: { busy?: string[]; stuck?: string[]; known?: Record<string, number> } = {}) => ({
  busy: (id: string) => (o.busy ?? []).includes(id),
  stuck: (id: string) => (o.stuck ?? []).includes(id),
  knownVersion: (id: string) => (o.known ?? {})[id] ?? 2,
});

describe("remoteCardUpdate", () => {
  it("brings in another space's text and look, keeping this copy where it is, and counts it as saved", () => {
    const mine = { ...fromRecord(record("a", "舊的")), x: 500 } as any;
    const remote = record("a", "新的", { backgroundColor: "#caffbf", customData: { kind: "sticky", fontSize: 24 } });
    const { elements, changed, adopt, waiting } = remoteCardUpdate([mine], [remote], here());
    expect(changed).toHaveLength(1);
    const next = elements[0] as any;
    expect(next).toMatchObject({ x: 500, backgroundColor: "#caffbf", customData: { kind: "sticky", fontSize: 24, text: "新的" } });
    expect(next.version).toBeGreaterThan(mine.version);
    expect(toInput(next).text).toBe("新的");
    expect(adopt).toEqual([{ el: next, serverVersion: 3 }]);
    expect(waiting).toEqual([]);
  });

  it("moves this copy's drawing version past the server's, so the next edit here never goes back below it", () => {
    const mine = fromRecord(record("a", "舊的"));
    const { changed } = remoteCardUpdate([mine], [record("a", "新的", { version: 12 })], here());
    expect(changed[0]!.version).toBe(12);
  });

  it("takes a newer version that reads the same as saved, without touching the scene", () => {
    const same = fromRecord(record("a", "一樣"));
    const { elements, changed, adopt } = remoteCardUpdate([same], [record("a", "一樣")], here());
    expect(changed).toEqual([]);
    expect(elements).toEqual([same]);
    expect(adopt).toEqual([{ el: same, serverVersion: 3 }]);
  });

  it("waits with a card busy here (being edited, or with changes not saved yet): it is fetched again later", () => {
    const busy = fromRecord(record("b", "正在改"));
    const { elements, changed, adopt, waiting } = remoteCardUpdate([busy], [record("b", "遠端的")], here({ busy: ["b"] }));
    expect([elements, changed, adopt, waiting]).toEqual([[busy], [], [], ["b"]]);
  });

  it("does not wait for a card whose changes here will never be saved (refused, or a conflict): only a reload helps", () => {
    const stuck = fromRecord(record("b", "衝突的"));
    const { elements, waiting } = remoteCardUpdate([stuck], [record("b", "遠端的")], here({ busy: ["b"], stuck: ["b"] }));
    expect([elements, waiting]).toEqual([[stuck], []]);
  });

  it("ignores what this tab has at that version or newer already (its own save may answer before the fetch)", () => {
    const mine = fromRecord(record("a", "我剛存的"));
    const result = remoteCardUpdate([mine], [record("a", "存之前的", {}, 3)], here({ known: { a: 4 } }));
    expect([result.elements, result.changed, result.adopt, result.waiting]).toEqual([[mine], [], [], []]);
    expect(remoteCardUpdate([mine], [record("a", "存之前的", {}, 4)], here({ known: { a: 4 } })).changed).toEqual([]);
  });

  it("leaves deleted elements alone, and what the server did not send", () => {
    const gone = { ...fromRecord(record("a", "舊的")), isDeleted: true } as any;
    const other = fromRecord(record("c", "不是共用的"));
    const { elements, changed, adopt, waiting } = remoteCardUpdate([gone, other], [record("a", "新的")], here());
    expect([elements, changed, adopt, waiting]).toEqual([[gone, other], [], [], []]);
  });
});
