import { describe, it, expect } from "vitest";
import {
  buildArrow, buildCard, buildEmbed, fitsKind, isHeldType, onlyHeld, buildFrame, buildImage, CARD_SIZE, cardTextAlign, cardVerticalAlign, defaultCardAlign, indicesAfter, newElementId, PLAIN_NOTE_COLOR, plainSticky, routeArrow,
} from "../src/elements";

const data = (el: { data: unknown }) => el.data as Record<string, any>;

describe("element builders", () => {
  it("builds cards the canvas recognises", () => {
    const [index] = indicesAfter(null, 1);
    const card = buildCard({ kind: "sticky", text: "筆記", x: 10, y: 20, index: index! });
    expect(card.kind).toBe("sticky");
    expect(card.text).toBe("筆記");
    expect(data(card)).toMatchObject({
      id: card.id, type: "embeddable", x: 10, y: 20, width: CARD_SIZE.sticky.width, height: CARD_SIZE.sticky.height,
      link: `thinkspace://card/${card.id}`, customData: { kind: "sticky" }, index, isDeleted: false, frameId: null,
      backgroundColor: CARD_SIZE.sticky.backgroundColor,
    });
    const sticky = buildCard({ kind: "sticky", text: "短", x: 0, y: 0, color: "#caffbf", width: 300, index: index! });
    expect(data(sticky)).toMatchObject({ width: 300, height: CARD_SIZE.sticky.height, backgroundColor: "#caffbf" });
  });

  it("turns a rectangle, ellipse or plain text card into the sticky note it became", () => {
    const old = (customData: Record<string, unknown>) => ({ width: 240, height: 140, strokeColor: "transparent", backgroundColor: "transparent", customData: { kind: "sticky", ...customData } });
    expect(plainSticky(old({ shape: "ellipse", fill: "#caffbf", fontSize: 18 }))).toEqual({
      width: 240, height: 140, strokeColor: "#bbbbbb", backgroundColor: "#caffbf",
      customData: { kind: "sticky", fontSize: 18, textAlign: "center", verticalAlign: "middle" },
    });
    // no fill: white; the alignment it chose stays
    expect(plainSticky(old({ shape: "rectangle", textAlign: "left" }))).toMatchObject({
      backgroundColor: PLAIN_NOTE_COLOR, customData: { kind: "sticky", textAlign: "left", verticalAlign: "middle" },
    });
    // plain text started top left, like a sticky note
    expect(plainSticky(old({ shape: "text" }))).toMatchObject({ backgroundColor: "#ffffff", customData: { kind: "sticky" } });
    expect(plainSticky(old({ shape: "text" })).customData).toEqual({ kind: "sticky" });
    // a sticky note is left as it is
    const note = { backgroundColor: "#fff3a3", customData: { kind: "sticky" } };
    expect(plainSticky(note)).toBe(note);
  });

  it("never makes an id that looks like a command-line option", () => {
    for (let i = 0; i < 3000; i++) expect(newElementId().startsWith("-")).toBe(false);
  });

  it("makes ids the server accepts", () => {
    for (let i = 0; i < 50; i++) expect(newElementId()).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  });

  it("orders indices after the last element", () => {
    const keys = indicesAfter("a5", 3);
    expect(keys).toHaveLength(3);
    expect([...keys].sort()).toEqual(keys);
    for (const k of keys) expect(k > "a5").toBe(true);
    expect(indicesAfter(null, 2)).toHaveLength(2);
  });

  it("orders indices after a hand-made index the library would reject", () => {
    for (const last of ["ak3x90", "a00", "Zz"]) {
      for (const k of indicesAfter(last, 2)) expect(k > last).toBe(true);
    }
  });

  it("binds an arrow to both ends", () => {
    const [i1, i2, i3] = indicesAfter(null, 3);
    const a = buildCard({ kind: "sticky", text: "甲", x: 0, y: 0, index: i1! });
    const b = buildCard({ kind: "sticky", text: "乙", x: 500, y: 0, index: i2! });
    const { arrow, from, to } = buildArrow({ from: a, to: b, index: i3! });
    expect(arrow.kind).toBe("shape");
    const d = data(arrow);
    expect(d.type).toBe("arrow");
    expect(d.startBinding.elementId).toBe(a.id);
    expect(d.endBinding.elementId).toBe(b.id);
    expect(data(from).boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);
    expect(data(to).boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);
    // the arrow runs between the cards' facing edges: right edge of 甲 (x 200) to left edge of 乙 (x 500)
    const start = d.x + d.points[0][0];
    const end = d.x + d.points[1][0];
    expect(start).toBeGreaterThanOrEqual(200);
    expect(end).toBeLessThanOrEqual(500);
    expect(end).toBeGreaterThan(start);
  });

  it("re-routes an arrow when one of its ends moves", () => {
    const [i1, i2, i3] = indicesAfter(null, 3);
    const a = buildCard({ kind: "sticky", text: "甲", x: 0, y: 0, index: i1! });
    const b = buildCard({ kind: "sticky", text: "乙", x: 500, y: 0, index: i2! });
    const { arrow } = buildArrow({ from: a, to: b, index: i3! });
    const movedB = { ...b, data: { ...data(b), x: 0, y: 600 } };
    const routed = data(routeArrow(arrow, a, movedB));
    expect(routed.startBinding).toEqual(data(arrow).startBinding);
    // now it points down: from 甲's bottom edge (y 200) to 乙's top edge (y 600)
    expect(routed.y).toBeGreaterThanOrEqual(200);
    expect(routed.y + routed.points[1][1]).toBeLessThanOrEqual(600);
    expect(routed.points[1][1]).toBeGreaterThan(0);
  });

  it("puts an element in a frame", () => {
    const [i1, i2] = indicesAfter(null, 2);
    const frame = buildFrame({ name: "分類", x: 0, y: 0, width: 800, height: 600, index: i1! });
    expect(frame).toMatchObject({ kind: "frame", text: "分類" });
    expect(data(frame)).toMatchObject({ type: "frame", name: "分類", width: 800, height: 600 });
    const card = buildCard({ kind: "sticky", text: "x", x: 10, y: 10, frameId: frame.id, index: i2! });
    expect(data(card).frameId).toBe(frame.id);
  });

  it("builds an image with its title", () => {
    const [index] = indicesAfter(null, 1);
    const img = buildImage({ fileId: "AbCdEfGhIjKlMnOpQrSt_-", title: "流程圖", x: 0, y: 0, width: 640, height: 480, index: index! });
    expect(img).toMatchObject({ kind: "image", text: "流程圖" });
    expect(data(img)).toMatchObject({
      type: "image", fileId: "AbCdEfGhIjKlMnOpQrSt_-", status: "saved", customData: { title: "流程圖" }, scale: [1, 1],
    });
  });
});

describe("card text alignment", () => {
  it("accepts only the alignments a card offers", () => {
    expect(cardTextAlign("center")).toBe("center");
    expect(cardTextAlign("justify")).toBeUndefined();
    expect(cardTextAlign(3)).toBeUndefined();
    expect(cardVerticalAlign("bottom")).toBe("bottom");
    expect(cardVerticalAlign("center")).toBeUndefined();
  });

  it("starts cards top left", () => {
    expect(defaultCardAlign()).toEqual({ textAlign: "left", verticalAlign: "top" });
  });

  it("keeps each kind as the Excalidraw type it is drawn as, never a frame that loads a web page by itself", () => {
    const card = buildCard({ kind: "sticky", text: "a", x: 0, y: 0, index: "a0" });
    expect(fitsKind(card.kind, card.data)).toBe(true);
    const frame = buildFrame({ name: "f", x: 0, y: 0, width: 1, height: 1, index: "a1" });
    expect(fitsKind(frame.kind, frame.data)).toBe(true);
    const embed = buildEmbed({ url: "https://example.com/", title: "", x: 0, y: 0, index: "a2" });
    expect(fitsKind(embed.kind, embed.data)).toBe(true);
    for (const type of ["rectangle", "diamond", "ellipse", "arrow", "line", "freedraw", "text", "embeddable"]) expect(fitsKind("shape", { type }), type).toBe(true);
    for (const type of ["iframe", "magicframe", "image", "frame", "selection", "", undefined, 3]) expect(fitsKind("shape", { type }), String(type)).toBe(false);
    for (const kind of ["sticky", "quote", "board", "embed", "image", "frame"] as const) expect(fitsKind(kind, { type: "iframe" }), kind).toBe(false);
    expect(fitsKind("shape", null)).toBe(false);
    expect(isHeldType("iframe")).toBe(false);
    expect(isHeldType("image")).toBe(true);
  });

  it("takes what a canvas does not hold out of a scene, and makes no new scene when all of it is held", () => {
    const scene = [{ id: "a", type: "rectangle" }, { id: "b", type: "iframe" }, { id: "c", type: "embeddable" }, { id: "d", type: "magicframe" }];
    expect(onlyHeld(scene)).toEqual([scene[0], scene[2]]);
    expect(onlyHeld([scene[0]!, scene[2]!])).toBeNull();
    expect(onlyHeld([])).toBeNull();
  });
});
