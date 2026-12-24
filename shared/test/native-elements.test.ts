import { describe, expect, it } from "vitest";
import { buildDraw, buildLine, buildShape, buildText, colorName, labelFor, placeLabel, fillHex, strokeHex, DraftError, NEW_SHAPE_APP_STATE } from "../src";

type El = Record<string, any>;
const d = (e: { data: unknown }) => e.data as El;

describe("buildShape", () => {
  it("draws a rectangle as the canvas does, with its colours by name", () => {
    const [box] = buildShape({ shape: "rectangle", x: 10, y: 20, width: 200, height: 120, stroke: "blue", fill: "yellow", index: "a1" });
    expect(box).toMatchObject({ kind: "shape", text: "" });
    expect(d(box!)).toMatchObject({
      type: "rectangle", x: 10, y: 20, width: 200, height: 120, strokeColor: "#1971c2", backgroundColor: "#fff3a3",
      roughness: 0, strokeWidth: 2, index: "a1", boundElements: null,
    });
  });

  it("is 160×100, black and transparent unless told otherwise", () => {
    const [e] = buildShape({ shape: "ellipse", x: 0, y: 0, index: "a1" });
    expect(d(e!)).toMatchObject({ type: "ellipse", width: 160, height: 100, strokeColor: "#1e1e1e", backgroundColor: "transparent" });
  });

  it("binds a label in its middle, both ways, as typing in a shape on the canvas does", () => {
    const [box, label] = buildShape({ shape: "rectangle", x: 0, y: 0, width: 200, height: 100, label: "Hi", index: "a1", labelIndex: "a2" });
    expect(d(box!).boundElements).toEqual([{ id: label!.id, type: "text" }]);
    expect(label).toMatchObject({ kind: "shape", text: "Hi" });
    const t = d(label!);
    expect(t).toMatchObject({
      type: "text", containerId: box!.id, text: "Hi", originalText: "Hi", textAlign: "center", verticalAlign: "middle",
      fontSize: 20, lineHeight: 1.25, autoResize: true, index: "a2",
    });
    // centred in the box
    expect(t.x + t.width / 2).toBeCloseTo(100);
    expect(t.y + t.height / 2).toBeCloseTo(50);
  });

  it("wraps a long label to fit and grows the shape to hold it", () => {
    const words = "一二三四五六七八九十".repeat(6);
    const [box, label] = buildShape({ shape: "rectangle", x: 0, y: 0, width: 160, height: 40, label: words, index: "a1", labelIndex: "a2" });
    const t = d(label!);
    expect(t.text.split("\n").length).toBeGreaterThan(1);
    expect(t.originalText).toBe(words);
    expect(t.width).toBeLessThanOrEqual(150);
    expect(d(box!).height).toBeGreaterThanOrEqual(t.height + 10);
  });

  it("refuses colours it does not know", () => {
    expect(() => buildShape({ shape: "diamond", x: 0, y: 0, stroke: "teal", index: "a1" })).toThrow(DraftError);
    expect(() => buildShape({ shape: "diamond", x: 0, y: 0, fill: "red", index: "a1" })).toThrow(DraftError);
  });
});

describe("the board's look for new elements (ADR 0078)", () => {
  it("draws shapes, arrows and words as a new element on the canvas is drawn: straight, 2 wide, solid, round, Nunito", () => {
    const [box, label] = buildShape({ shape: "rectangle", x: 0, y: 0, label: "想法", index: "a1", labelIndex: "a2" });
    const arrow = buildLine({ points: [[0, 0], [100, 0]], arrowhead: "end", index: "a3" });
    const words = buildText({ text: "獨立的字", x: 0, y: 0, index: "a4" });
    const canvas = NEW_SHAPE_APP_STATE;
    for (const el of [box!, arrow]) {
      expect(d(el)).toMatchObject({ roughness: canvas.currentItemRoughness, strokeWidth: canvas.currentItemStrokeWidth, strokeStyle: canvas.currentItemStrokeStyle, fillStyle: canvas.currentItemFillStyle });
    }
    expect(d(box!).roundness).toEqual({ type: 3 });
    // a "sharp" arrow: no curve, not elbowed
    expect(d(arrow)).toMatchObject({ roundness: null, elbowed: false });
    for (const el of [label!, words]) expect(d(el).fontFamily).toBe(canvas.currentItemFontFamily);
    expect(canvas.currentItemFontFamily).toBe(6);
  });
});

describe("buildText", () => {
  it("is free text sized to its words", () => {
    const t = buildText({ text: "hello\nworld!", x: 5, y: 6, color: "red", index: "a1" });
    expect(t).toMatchObject({ kind: "shape", text: "hello\nworld!" });
    expect(d(t)).toMatchObject({
      type: "text", x: 5, y: 6, strokeColor: "#e03131", fontSize: 20, containerId: null, textAlign: "left", verticalAlign: "top",
      text: "hello\nworld!", originalText: "hello\nworld!", autoResize: true,
    });
    expect(d(t).height).toBe(2 * 20 * 1.25);
    expect(d(t).width).toBeGreaterThan(0);
  });
  it("takes a font size", () => {
    expect(d(buildText({ text: "x", x: 0, y: 0, fontSize: 36, index: "a1" })).fontSize).toBe(36);
  });
});

describe("buildLine", () => {
  it("is a line through points given on the space, kept relative to its first", () => {
    const l = buildLine({ points: [[100, 100], [200, 150], [300, 100]], index: "a1" });
    expect(d(l)).toMatchObject({
      type: "line", x: 100, y: 100, width: 200, height: 50, points: [[0, 0], [100, 50], [200, 0]],
      startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null,
    });
  });
  it("is an arrow bound to nothing when it has an arrowhead", () => {
    expect(d(buildLine({ points: [[0, 0], [10, 0]], arrowhead: "end", stroke: "green", index: "a1" })))
      .toMatchObject({ type: "arrow", startArrowhead: null, endArrowhead: "arrow", strokeColor: "#2f9e44", startBinding: null, endBinding: null, elbowed: false });
    expect(d(buildLine({ points: [[0, 0], [10, 0]], arrowhead: "both", index: "a1" })))
      .toMatchObject({ startArrowhead: "arrow", endArrowhead: "arrow" });
  });
  it("needs two points and no more than a thousand", () => {
    expect(() => buildLine({ points: [[0, 0]], index: "a1" })).toThrow(DraftError);
    expect(() => buildLine({ points: Array.from({ length: 1001 }, (_, i) => [i, 0] as [number, number]), index: "a1" })).toThrow(DraftError);
  });
});

describe("buildDraw", () => {
  it("is a freehand line", () => {
    const f = buildDraw({ points: [[10, 10], [12, 15], [20, 18]], stroke: "purple", index: "a1" });
    expect(d(f)).toMatchObject({
      type: "freedraw", x: 10, y: 10, width: 10, height: 8, points: [[0, 0], [2, 5], [10, 8]], pressures: [], simulatePressure: true,
      strokeColor: "#9c36b5",
    });
  });
});

describe("labels", () => {
  it("puts an arrow's label at its middle", () => {
    const arrow = buildLine({ points: [[0, 0], [200, 100]], arrowhead: "end", index: "a1" });
    const { container, label } = labelFor(arrow, "因為", { index: "a2" });
    expect(d(container).boundElements).toEqual([{ id: label.id, type: "text" }]);
    const t = d(label);
    expect(t.containerId).toBe(arrow.id);
    expect(t.x + t.width / 2).toBeCloseTo(100);
    expect(t.y + t.height / 2).toBeCloseTo(50);
  });
  it("brings a label back to the middle of its moved container", () => {
    const [box, label] = buildShape({ shape: "rectangle", x: 0, y: 0, width: 200, height: 100, label: "Hi", index: "a1", labelIndex: "a2" });
    const moved = { ...box!, data: { ...d(box!), x: 500, y: 300 } };
    const t = d(placeLabel(moved, label!));
    expect(t.x + t.width / 2).toBeCloseTo(600);
    expect(t.y + t.height / 2).toBeCloseTo(350);
  });
});

describe("colours", () => {
  it("names a colour it knows and gives the code of one it does not", () => {
    expect(strokeHex(undefined)).toBe("#1e1e1e");
    expect(fillHex(undefined)).toBe("transparent");
    expect(colorName("#1971c2", "stroke")).toBe("blue");
    expect(colorName("#a0c4ff", "fill")).toBe("blue");
    expect(colorName("#123456", "stroke")).toBe("#123456");
    expect(colorName("transparent", "fill")).toBeUndefined();
  });
});
