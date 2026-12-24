import { describe, expect, it } from "vitest";
import { buildArticleCard, buildLine, buildShape, buildText, describeElement, describeElements, type ElementInput, type ElementRecord } from "../src";

const shape = (groupIds: string[]): ElementRecord => ({
  id: "r", spaceId: "s", kind: "shape", text: "", version: 1, updatedAt: 0, deleted: false,
  data: { id: "r", type: "rectangle", x: 0, y: 0, width: 10, height: 10, groupIds, frameId: null },
} as ElementRecord);

describe("describeElement", () => {
  it("names a drawn shape's outermost group, so what came from one library item reads as one", () => {
    expect(describeElement(shape(["inner", "outer"]), false)).toMatchObject({ kind: "shape", group: "outer" });
    expect(describeElement(shape([]), false)).not.toHaveProperty("group");
  });

  it("reads an article card (文章卡) as the article it shows, by its id", () => {
    const card = buildArticleCard({ articleId: "a9", x: 1, y: 2, index: "a0" });
    const r = { ...card, spaceId: "s", version: 1, updatedAt: 0, deleted: false } as ElementRecord;
    expect(describeElement(r, false)).toEqual({ kind: "reading", id: card.id, x: 1, y: 2, width: 260, height: 180, frameId: null, article: "a9" });
  });
});

describe("describeElements", () => {
  const record = (e: ElementInput): ElementRecord => ({ ...e, spaceId: "s", version: 1, updatedAt: 0, deleted: false } as ElementRecord);
  it("reads a shape with its label, colours by name, a line by its points, and leaves the label out on its own", () => {
    const [box, label] = buildShape({ shape: "rectangle", x: 0, y: 0, width: 200, height: 100, label: "Hi", stroke: "blue", fill: "yellow", index: "a1", labelIndex: "a2" });
    const line = buildLine({ points: [[10, 10], [110, 60]], arrowhead: "end", stroke: "red", index: "a3" });
    const free = buildText({ text: "注意", x: 0, y: 200, color: "green", index: "a4" });
    const rows = describeElements([box!, label!, line, free].map(record), false);
    expect(rows.map((r) => r.id)).toEqual([box!.id, line.id, free.id]);
    expect(rows[0]).toMatchObject({ kind: "shape", shapeType: "rectangle", label: "Hi", stroke: "blue", fill: "yellow" });
    expect(rows[1]).toMatchObject({ kind: "arrow", from: null, to: null, points: [[10, 10], [110, 60]], arrowhead: "end", stroke: "red" });
    expect(rows[2]).toMatchObject({ kind: "shape", shapeType: "text", text: "注意", stroke: "green" });
    expect(rows[2]).not.toHaveProperty("fill");
  });
});

