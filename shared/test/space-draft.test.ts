import { describe, expect, it } from "vitest";
import { buildCard, buildFrame, buildShape, DraftError, SpaceDraft, type ElementRecord, type LibraryItem, type SpaceRecord } from "../src";

const space: SpaceRecord = { id: "s1", name: "白板", createdAt: 0, updatedAt: 0 };
const sticky = (id: string, version = 3): ElementRecord => {
  const c = buildCard({ kind: "sticky", text: id, x: 0, y: 0, index: "a0" });
  return { ...c, id, data: { ...(c.data as object), id }, spaceId: "s1", version, updatedAt: 0, deleted: false } as ElementRecord;
};

describe("SpaceDraft", () => {
  it("saves additions and the elements they change in one atomic batch, each based on its version", () => {
    const draft = new SpaceDraft(space, [sticky("a"), sticky("b", 5)], 1);
    const note = draft.addCard("sticky", { text: "新的", x: 10, y: 20 });
    const arrow = draft.addArrow("a", note);
    const batch = draft.batch();
    expect(batch.atomic).toBe(true);
    expect(batch.upserts.map((u) => u.id).sort()).toEqual([note, arrow, "a"].sort());
    expect(batch.base).toEqual({ [note]: 0, [arrow]: 0, a: 3 });
    expect(draft.created).toEqual([note, arrow]);
  });

  it("bases a change on the version its asker read, so a stale one conflicts", () => {
    const draft = new SpaceDraft(space, [sticky("a", 7)], 1);
    draft.expect("a", 4);
    draft.update("a", { text: "改過" });
    expect(draft.batch()).toMatchObject({ base: { a: 4 }, upserts: [{ id: "a", text: "改過" }] });
  });

  it("adds an article card that keeps only the article's id, in a frame", () => {
    const frame = buildFrame({ name: "框", x: 0, y: 0, width: 600, height: 400, index: "a0" });
    const draft = new SpaceDraft(space, [{ ...frame, spaceId: "s1", version: 1, updatedAt: 0, deleted: false } as ElementRecord], 1);
    const id = draft.addArticleCard({ articleId: "art1", x: 40, y: 50, frame: frame.id });
    const el = draft.get(id);
    expect(el).toMatchObject({ kind: "reading", text: "[[art1|]]" });
    expect(el.data).toMatchObject({ type: "embeddable", x: 40, y: 50, frameId: frame.id, customData: { kind: "reading", article: "art1" } });
    expect(draft.created).toEqual([id]);
  });

  it("draws what it adds above every index the space ever had, the deleted elements' too", () => {
    // an open canvas still holds a deleted element at its index: one added at that index would tie with it
    const draft = new SpaceDraft(space, [sticky("a")], 1, "a5");
    const first = draft.addCard("sticky", { text: "新", x: 0, y: 0 });
    const second = draft.addCard("sticky", { text: "又新", x: 0, y: 0 });
    const [i1, i2] = [first, second].map((id) => (draft.get(id).data as { index: string }).index);
    expect(i1! > "a5").toBe(true);
    expect(i2! > i1!).toBe(true);
    // a live one above it still counts
    const above = new SpaceDraft(space, [sticky("a")], 1, "Zz");
    expect((above.get(above.addCard("sticky", { text: "新", x: 0, y: 0 })).data as { index: string }).index > "a0").toBe(true);
  });

  it("deletes a shape and the arrow on it whichever is named first", () => {
    for (const order of [["a", "arrow"], ["arrow", "a"]]) {
      const made = new SpaceDraft(space, [sticky("a"), sticky("b")], 1);
      const arrow = made.addArrow("a", "b");
      const saved = ["a", "b", arrow].map((id) => ({ ...made.get(id), version: 1, spaceId: "s1", updatedAt: 0, deleted: false }) as ElementRecord);
      const draft = new SpaceDraft(space, saved, 1);
      for (const which of order) draft.delete(which === "arrow" ? arrow : which);
      expect(draft.batch().deletes.sort()).toEqual(["a", arrow].sort());
    }
    expect(() => new SpaceDraft(space, [sticky("a")], 1).delete("nope")).toThrow("這個白板裡沒有元素 nope");
  });

  it("refuses what a space cannot take, in words", () => {
    const draft = new SpaceDraft(space, [sticky("a")], 1);
    expect(() => draft.update("nope", { x: 1 })).toThrow(DraftError);
    expect(() => draft.expect("nope", 1)).toThrow("這個白板裡沒有元素 nope");
    expect(() => draft.addArrow("a", "a")).toThrow("箭頭的兩端不能是同一個元素");
    expect(() => draft.addEmbed({ url: "ftp://x", title: "", x: 0, y: 0 })).toThrow(DraftError);
  });

  const item: LibraryItem = {
    id: "lib", name: "資料庫", elements: [
      { id: "box", type: "rectangle", x: 0, y: 10, width: 100, height: 80, groupIds: [], frameId: null, boundElements: null, isDeleted: false },
      { id: "top", type: "ellipse", x: 0, y: 0, width: 100, height: 20, groupIds: [], frameId: null, boundElements: null, isDeleted: false },
    ],
  };

  it("adds a library item after everything else, in its order, and an arrow can bind to it", () => {
    const draft = new SpaceDraft(space, [sticky("a")], 1);
    const { ids, anchor } = draft.addLibraryItem(item, { x: 300, y: 40 });
    expect(ids).toHaveLength(2);
    expect(draft.created).toEqual(ids);
    const [box, top] = ids.map((id) => draft.get(id).data as Record<string, any>);
    expect(box).toMatchObject({ type: "rectangle", x: 300, y: 50 });
    expect(box!.index > "a0" && top!.index > box!.index).toBe(true);
    expect(anchor).toBe(ids[0]);
    const arrow = draft.addArrow("a", anchor!);
    expect((draft.get(arrow).data as Record<string, any>).endBinding.elementId).toBe(ids[0]);
  });

  it("puts a library item in a frame of the space, and refuses one that is not a frame", () => {
    const f = buildFrame({ name: "框", x: 0, y: 0, width: 800, height: 600, index: "a1" });
    const frame = { ...f, spaceId: "s1", version: 1, updatedAt: 0, deleted: false } as ElementRecord;
    const draft = new SpaceDraft(space, [sticky("a"), frame], 1);
    const { ids } = draft.addLibraryItem(item, { x: 10, y: 10, frame: frame.id });
    for (const id of ids) expect((draft.get(id).data as Record<string, any>).frameId).toBe(frame.id);
    expect(() => draft.addLibraryItem(item, { x: 0, y: 0, frame: "a" })).toThrow("不是框");
  });

  it("moves several elements together, arrows and all", () => {
    const draft = new SpaceDraft(space, [sticky("a")], 1);
    const { ids, anchor } = draft.addLibraryItem(item, { x: 0, y: 0 });
    const arrow = draft.addArrow("a", anchor!);
    const before = { ...(draft.get(arrow).data as Record<string, any>) };
    draft.move(ids, 500, 0);
    expect(ids.map((id) => (draft.get(id).data as Record<string, any>).x)).toEqual([500, 500]);
    expect((draft.get(arrow).data as Record<string, any>).width).not.toBe(before.width);
  });

  it("moves an item with an arrow of its own as it is, rerouting only arrows from outside", () => {
    const flow: LibraryItem = { id: "flow", elements: [
      { id: "p", type: "rectangle", x: 0, y: 0, width: 100, height: 50, groupIds: [], boundElements: [{ id: "ar", type: "arrow" }], isDeleted: false },
      { id: "q", type: "rectangle", x: 300, y: 0, width: 100, height: 50, groupIds: [], boundElements: [{ id: "ar", type: "arrow" }], isDeleted: false },
      { id: "ar", type: "arrow", x: 105, y: 25, width: 190, height: 20, points: [[0, 0], [90, 20], [190, 0]], groupIds: [],
        startBinding: { elementId: "p", focus: 0, gap: 5 }, endBinding: { elementId: "q", focus: 0, gap: 5 }, isDeleted: false },
    ] };
    const draft = new SpaceDraft(space, [sticky("a")], 1);
    const { ids, anchor } = draft.addLibraryItem(flow, { x: 0, y: 0 });
    const outside = draft.addArrow("a", anchor!);
    const before = { ...(draft.get(outside).data as Record<string, any>) };
    draft.move(ids, 1000, 500);
    const arrow = draft.get(ids[2]!).data as Record<string, any>;
    expect([arrow.x, arrow.y, arrow.points]).toEqual([1105, 525, [[0, 0], [90, 20], [190, 0]]]);
    expect((draft.get(outside).data as Record<string, any>).width).not.toBe(before.width);
  });

  it("refuses to write more elements at once than a save takes", () => {
    const big: LibraryItem = { id: "big", elements: Array.from({ length: 1500 }, (_, i) => (
      { id: `e${i}`, type: "rectangle", x: i, y: 0, width: 1, height: 1, groupIds: [], isDeleted: false })) };
    const draft = new SpaceDraft(space, [], 1);
    draft.addLibraryItem(big, { x: 0, y: 0 });
    expect(() => draft.addLibraryItem(big, { x: 0, y: 0 })).toThrow("2000");
  });
});

describe("SpaceDraft: Excalidraw's own elements", () => {
  type El = Record<string, any>;
  const data = (draft: SpaceDraft, id: string) => draft.get(id).data as El;
  const mid = (d: El) => ({ x: d.x + d.width / 2, y: d.y + d.height / 2 });

  it("adds a shape with its label, text, a line and a drawing, in order, above everything", () => {
    const draft = new SpaceDraft(space, [sticky("a")], 1);
    const box = draft.addShape({ shape: "rectangle", x: 0, y: 0, width: 200, height: 100, label: "Hi", fill: "blue" });
    expect(box.ids).toHaveLength(2);
    const [shapeId, labelId] = box.ids;
    expect(box.id).toBe(shapeId);
    const t = draft.addText({ text: "注意", x: 300, y: 0, color: "red" });
    const l = draft.addLine({ points: [[0, 200], [100, 250]], arrowhead: "end" });
    const f = draft.addDraw({ points: [[0, 300], [5, 305]] });
    expect(draft.created).toEqual([shapeId, labelId, t, l, f]);
    const indices = draft.created.map((id) => data(draft, id).index as string);
    expect([...indices].sort()).toEqual(indices);
    expect(indices[0]! > "a0").toBe(true);
    expect(data(draft, labelId!)).toMatchObject({ containerId: shapeId, text: "Hi" });
  });

  it("puts them in a frame of the space", () => {
    const frame = buildFrame({ name: "F", x: 0, y: 0, width: 500, height: 500, index: "a1" });
    const draft = new SpaceDraft(space, [{ ...frame, spaceId: "s1", version: 1, updatedAt: 0, deleted: false } as ElementRecord], 1);
    const box = draft.addShape({ shape: "ellipse", x: 10, y: 10, label: "x", frame: frame.id });
    for (const id of box.ids) expect(data(draft, id).frameId).toBe(frame.id);
    expect(data(draft, draft.addText({ text: "t", x: 0, y: 0, frame: frame.id })).frameId).toBe(frame.id);
  });

  it("labels an arrow and colours it", () => {
    const draft = new SpaceDraft(space, [sticky("a"), { ...sticky("b"), data: { ...(sticky("b").data as El), x: 400 } } as ElementRecord], 1);
    const arrow = draft.addArrow("a", "b", { label: "因為", stroke: "red" });
    const a = data(draft, arrow);
    expect(a.strokeColor).toBe("#e03131");
    const labelId = (a.boundElements as { id: string; type: string }[]).find((b) => b.type === "text")!.id;
    expect(data(draft, labelId)).toMatchObject({ containerId: arrow, text: "因為" });
    expect(draft.created).toEqual([arrow, labelId]);
  });

  it("moves and resizes a shape with its label, and its arrows' labels follow", () => {
    const draft = new SpaceDraft(space, [sticky("a")], 1);
    const box = draft.addShape({ shape: "rectangle", x: 0, y: 0, width: 200, height: 100, label: "Hi" });
    const arrow = draft.addArrow(box.id, "a", { label: "到" });
    draft.update(box.id, { x: 500, y: 300, width: 300 });
    expect(mid(data(draft, box.ids[1]!))).toEqual(expect.objectContaining({ x: 650, y: 350 }));
    const a = data(draft, arrow);
    const arrowLabel = (a.boundElements as { id: string; type: string }[]).find((b) => b.type === "text")!.id;
    const l = data(draft, arrowLabel);
    const p = a.points as [number, number][];
    expect(l.x + l.width / 2).toBeCloseTo(a.x + (p[0]![0] + p[1]![0]) / 2);
    expect(l.y + l.height / 2).toBeCloseTo(a.y + (p[0]![1] + p[1]![1]) / 2);
  });

  it("changes a shape's label (adding one it had not), and free text's words", () => {
    const draft = new SpaceDraft(space, [], 1);
    const box = draft.addShape({ shape: "diamond", x: 0, y: 0 });
    expect(box.ids).toHaveLength(1);
    draft.update(box.id, { label: "新的" });
    const labelId = (data(draft, box.id).boundElements as { id: string }[])[0]!.id;
    expect(draft.get(labelId)).toMatchObject({ text: "新的" });
    draft.update(box.id, { label: "再改" });
    expect(draft.get(labelId)).toMatchObject({ text: "再改" });
    expect((data(draft, box.id).boundElements as unknown[]).length).toBe(1);
    const t = draft.addText({ text: "a", x: 0, y: 0 });
    draft.update(t, { text: "longer words" });
    expect(draft.get(t)).toMatchObject({ text: "longer words" });
    expect(data(draft, t)).toMatchObject({ text: "longer words", originalText: "longer words" });
    expect(() => draft.update(t, { label: "x" })).toThrow(DraftError);
    expect(() => draft.update(box.id, { text: "x" })).toThrow(DraftError);
  });

  it("takes a label away when it is changed to nothing, and deletes a shape's label with it", () => {
    const draft = new SpaceDraft(space, [], 1);
    const box = draft.addShape({ shape: "rectangle", x: 0, y: 0, label: "x" });
    draft.update(box.id, { label: "" });
    expect(data(draft, box.id).boundElements).toBeNull();
    expect(() => draft.get(box.ids[1]!)).toThrow();
    const other = draft.addShape({ shape: "rectangle", x: 0, y: 0, label: "y" });
    draft.delete(other.id);
    expect(draft.batch().deletes).toEqual([]);
    expect(draft.batch().upserts.map((u) => u.id)).not.toContain(other.ids[1]);
  });

  it("refuses words in a label it cannot hold, and colours it does not know", () => {
    const draft = new SpaceDraft(space, [], 1);
    expect(() => draft.addText({ text: "x".repeat(5001), x: 0, y: 0 })).toThrow(DraftError);
    expect(() => draft.addShape({ shape: "rectangle", x: 0, y: 0, stroke: "teal" })).toThrow(DraftError);
  });
});

describe("SpaceDraft: labels after review", () => {
  type El = Record<string, any>;
  const data = (draft: SpaceDraft, id: string) => draft.get(id).data as El;
  const frameRecord = (name: string) => {
    const f = buildFrame({ name, x: 0, y: 0, width: 2000, height: 2000, index: "a0" });
    return { ...f, spaceId: "s1", version: 1, updatedAt: 0, deleted: false } as ElementRecord;
  };

  it("takes a label along to another frame, and out of one", () => {
    const [f1, f2] = [frameRecord("一"), frameRecord("二")];
    const draft = new SpaceDraft(space, [f1, f2], 1);
    const box = draft.addShape({ shape: "rectangle", x: 10, y: 10, label: "x", frame: f1.id });
    draft.update(box.id, { frame: f2.id });
    expect(data(draft, box.ids[1]!).frameId).toBe(f2.id);
    draft.update(box.id, { frame: null });
    expect(data(draft, box.ids[1]!).frameId).toBeNull();
  });

  it("wraps a label again when its shape narrows, and reroutes arrows when a label grows its shape", () => {
    const draft = new SpaceDraft(space, [sticky("a")], 1);
    const box = draft.addShape({ shape: "rectangle", x: 0, y: 500, width: 400, height: 60, label: "一二三四五六七八九十" });
    const arrow = draft.addArrow("a", box.id);
    draft.update(box.id, { width: 80 });
    expect(data(draft, box.ids[1]!).text.split("\n").length).toBeGreaterThan(1);
    expect(data(draft, box.id).height).toBeGreaterThan(60);
    const before = JSON.stringify(data(draft, arrow).points);
    draft.update(box.id, { label: "一二三四五六七八九十".repeat(8) });
    expect(JSON.stringify(data(draft, arrow).points)).not.toBe(before);
  });

  it("keeps a label in its shape's group when it changes", () => {
    const draft = new SpaceDraft(space, [], 1);
    const box = draft.addShape({ shape: "rectangle", x: 0, y: 0, label: "x" });
    const c = draft.get(box.id);
    draft.update(box.id, { x: 0 });
    // as a library item's shape would be
    (draft as any).put({ ...c, data: { ...(c.data as El), groupIds: ["g"] } });
    const l = draft.get(box.ids[1]!);
    (draft as any).put({ ...l, data: { ...(l.data as El), groupIds: ["g"] } });
    draft.update(box.id, { label: "y" });
    expect(data(draft, box.ids[1]!).groupIds).toEqual(["g"]);
  });

  it("unbinds a label deleted on its own", () => {
    const label = buildShape({ shape: "rectangle", x: 0, y: 0, label: "x", index: "a1", labelIndex: "a2" });
    const records = label.map((e) => ({ ...e, spaceId: "s1", version: 1, updatedAt: 0, deleted: false } as ElementRecord));
    const draft = new SpaceDraft(space, records, 1);
    draft.delete(label[1]!.id);
    expect(data(draft, label[0]!.id).boundElements).toBeNull();
    expect(draft.batch().deletes).toEqual([label[1]!.id]);
  });
});
