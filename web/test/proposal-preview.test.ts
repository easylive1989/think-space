import { describe, expect, it } from "vitest";
import type { ElementInput } from "@think/shared";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { MARK_PAD, markAt, proposalPreview } from "../src/canvas/proposal-preview";

const rect = (id: string, x: number, more: Record<string, unknown> = {}): ElementInput => ({
  id, kind: "shape", text: "", data: { id, type: "rectangle", x, y: 0, width: 100, height: 50, angle: 0, index: `a${id}`, isDeleted: false, ...more },
});
const live = (...inputs: ElementInput[]) => inputs.map((e) => e.data as ExcalidrawElement);

describe("a free board's proposal drawn", () => {
  it("draws what is added and changed as proposed, and keeps what is deleted, faded", () => {
    const a = rect("a", 0);
    const b = rect("b", 200);
    const c = rect("c", 400);
    const preview = proposalPreview(live(a, b, c), {
      before: { b, c },
      after: { b: rect("b", 250), c: null, d: rect("d", 600) },
    });
    const by = Object.fromEntries(preview.elements.map((el) => [el.id, el]));
    expect(Object.keys(by).sort()).toEqual(["a", "b", "c", "d"]);
    expect(by.b!.x).toBe(250);
    expect(by.c!.opacity).toBe(35);
    expect(by.c!.isDeleted).toBe(false);
    expect(preview.marks.map((m) => [m.id, m.change])).toEqual([["d", "added"], ["b", "changed"], ["c", "removed"]]);
    expect(preview.marks[0]).toMatchObject({ x: 600 - MARK_PAD, y: -MARK_PAD, width: 100 + 2 * MARK_PAD, height: 50 + 2 * MARK_PAD });
  });

  it("leaves the board's own elements as they are", () => {
    const a = rect("a", 0);
    const scene = live(a);
    proposalPreview(scene, { before: { a }, after: { a: null } });
    expect(scene[0]!.opacity).toBeUndefined();
  });

  it("puts a sticky note's words where the card reads them", () => {
    const note: ElementInput = { id: "n", kind: "sticky", text: "新的想法", data: { id: "n", type: "embeddable", x: 0, y: 0, width: 200, height: 120, link: "thinkspace://card/n", customData: { kind: "sticky" } } };
    const [el] = proposalPreview([], { before: {}, after: { n: note } }).elements;
    expect(el!.customData).toMatchObject({ kind: "sticky", text: "新的想法" });
  });

  it("marks a line by where its points go, not by its first point", () => {
    const arrow: ElementInput = { id: "l", kind: "shape", text: "", data: { id: "l", type: "arrow", x: 100, y: 100, width: 80, height: 40, points: [[0, 0], [-80, 40]] } };
    const [mark] = proposalPreview([], { before: {}, after: { l: arrow } }).marks;
    expect(mark).toMatchObject({ x: 20 - MARK_PAD, y: 100 - MARK_PAD, width: 80 + 2 * MARK_PAD, height: 40 + 2 * MARK_PAD });
  });

  it("marks a shape and the words in it once", () => {
    const box = rect("box", 0);
    const words: ElementInput = { id: "w", kind: "shape", text: "字", data: { id: "w", type: "text", x: 40, y: 15, width: 20, height: 20, containerId: "box", text: "字" } };
    const preview = proposalPreview([], { before: {}, after: { box, w: words } });
    expect(preview.marks.map((m) => m.id)).toEqual(["box"]);
    expect(preview.elements).toHaveLength(2);
  });

  it("finds the mark a point is in, the smallest of nested ones", () => {
    const { marks } = proposalPreview([], { before: {}, after: { big: rect("big", 0, { width: 400, height: 300 }), small: rect("small", 50, { y: 50 }) } });
    expect(markAt(marks, 60, 60)?.id).toBe("small");
    expect(markAt(marks, 300, 200)?.id).toBe("big");
    expect(markAt(marks, 900, 900)).toBeUndefined();
  });
});
