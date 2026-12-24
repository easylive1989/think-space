import { describe, it, expect } from "vitest";
import type { ElementInput } from "../src/model";
import {
  buildCard, buildCardCopy, buildEmbed, buildFrame, buildImage, canShare, sameSharedContent, sharedCardContent,
  withSharedCardContent,
} from "../src/elements";
import { openTarget } from "../src/links";

const data = (el: { data: unknown }) => el.data as Record<string, any>;
const withData = (el: ElementInput, patch: Record<string, unknown>): ElementInput => ({ ...el, data: { ...data(el), ...patch } });

describe("canShare", () => {
  it("covers sticky notes alone: not embeds (2026-12-10), nothing drawn with Excalidraw's own tools", () => {
    expect(canShare("sticky")).toBe(true);
    expect(["embed", "markdown", "image", "frame", "shape"].some((k) => canShare(k as never))).toBe(false);
  });
});

describe("sharedCardContent", () => {
  const card = buildCard({ kind: "sticky", text: "想法", x: 0, y: 0, color: "#caffbf", index: "a0" });

  it("is the text and the look, not where the card sits", () => {
    const moved = withData(card, { x: 500, y: -40, width: 300, height: 260, angle: 1, index: "b5", frameId: "f1", groupIds: ["g"] });
    expect(sameSharedContent(card, moved)).toBe(true);
    expect(sharedCardContent(moved)).toEqual(sharedCardContent(card));
  });

  it("changes with the text, the colour and anything in customData", () => {
    expect(sameSharedContent(card, { ...card, text: "別的想法" })).toBe(false);
    expect(sameSharedContent(card, withData(card, { backgroundColor: "#a0c4ff" }))).toBe(false);
    for (const patch of [{ fontSize: 24 }, { textAlign: "center" }, { verticalAlign: "bottom" }]) {
      expect(sameSharedContent(card, withData(card, { customData: { ...data(card).customData, ...patch } }))).toBe(false);
    }
  });

  it("does not depend on the order customData's keys were written in", () => {
    const a = withData(card, { customData: { kind: "sticky", fontSize: 18, textAlign: "right" } });
    const b = withData(card, { customData: { textAlign: "right", fontSize: 18, kind: "sticky" } });
    expect(sameSharedContent(a, b)).toBe(true);
  });

  it("leaves out a card's own link", () => {
    // a card's link names the element it is on, so two copies of one card always differ there
    expect(sameSharedContent(card, withData(card, { link: "thinkspace://card/other" }))).toBe(true);
  });
});

describe("withSharedCardContent", () => {
  it("takes the text and the look, and keeps the copy's own place and identity", () => {
    const copy = withData(buildCard({ kind: "sticky", text: "舊", x: 10, y: 20, index: "a3" }), { width: 320, angle: 0.5, frameId: "f1" });
    const edited = withData(buildCard({ kind: "sticky", text: "新", x: 900, y: 900, color: "#ffc6ff", index: "z0" }),
      { customData: { kind: "sticky", fontSize: 24, textAlign: "center" } });
    const next = withSharedCardContent(copy, edited);
    expect(next.id).toBe(copy.id);
    expect(next.kind).toBe("sticky");
    expect(next.text).toBe("新");
    expect(data(next)).toMatchObject({
      id: copy.id, x: 10, y: 20, width: 320, angle: 0.5, frameId: "f1", index: "a3", link: data(copy).link,
      backgroundColor: "#ffc6ff", customData: { kind: "sticky", fontSize: 24, textAlign: "center" },
    });
    expect(sameSharedContent(next, edited)).toBe(true);
  });

  it("is a new version of the copy, edited when the written copy was", () => {
    // a rewritten copy whose drawing version stayed behind, or that reads as edited after it reached the server,
    // would tell a visitor it was edited from somewhere else
    const copy = withData(buildCard({ kind: "sticky", text: "舊", x: 0, y: 0, index: "a0" }), { version: 4, versionNonce: 7, updated: 1 });
    const edited = withData(buildCard({ kind: "sticky", text: "新", x: 0, y: 0, index: "a0" }), { version: 9, versionNonce: 33, updated: 500 });
    const next = data(withSharedCardContent(copy, edited));
    expect(next).toMatchObject({ version: 5, versionNonce: 33, updated: 500 });
    // the same every time: the server's rules stay deterministic
    expect(data(withSharedCardContent(copy, edited))).toEqual(next);
  });

  it("drops a setting the edited card no longer has", () => {
    const copy = withData(buildCard({ kind: "sticky", text: "t", x: 0, y: 0, index: "a0" }), { customData: { kind: "sticky", fontSize: 24 } });
    const edited = buildCard({ kind: "sticky", text: "t", x: 0, y: 0, index: "a0" });
    expect(data(withSharedCardContent(copy, edited)).customData).toEqual({ kind: "sticky" });
  });
});

describe("buildCardCopy", () => {
  const source = withData(buildCard({ kind: "sticky", text: "筆記", x: 0, y: 0, index: "a0" }), {
    width: 400, height: 300, angle: 0.25, frameId: "frame-in-a", groupIds: ["group-in-a"], locked: true,
    boundElements: [{ id: "arrow-in-a", type: "arrow" }], customData: { kind: "sticky", fontSize: 18 },
  });

  it("is a new element with the card's text and look, free of the source space's frames, groups and arrows", () => {
    const copy = buildCardCopy(source, { existing: [] });
    expect(copy.id).not.toBe(source.id);
    expect(copy.kind).toBe("sticky");
    expect(copy.text).toBe("筆記");
    expect(data(copy)).toMatchObject({
      id: copy.id, type: "embeddable", link: `thinkspace://card/${copy.id}`, width: 400, height: 300, angle: 0.25,
      frameId: null, groupIds: [], boundElements: null, locked: false, isDeleted: false, version: 1,
      customData: { kind: "sticky", fontSize: 18 },
    });
    expect(sameSharedContent(copy, source)).toBe(true);
  });

  it("centres it on the given point", () => {
    expect(data(buildCardCopy(source, { existing: [], center: { x: 1000, y: 500 } }))).toMatchObject({ x: 800, y: 350 });
  });

  it("without a point, goes to the right of what is there, top-aligned, drawn above everything", () => {
    const existing = [
      { data: { x: 0, y: 50, width: 100, height: 100, index: "a0" } },
      { data: { x: 300, y: -20, width: 200, height: 80, index: "a2" } },
      { data: { x: 5000, y: -900, width: 10, height: 10, index: "a9", isDeleted: true } },
    ];
    const copy = buildCardCopy(source, { existing });
    expect(data(copy)).toMatchObject({ x: 580, y: -20 });
    expect(data(copy).index > "a2").toBe(true);
    expect(data(buildCardCopy(source, { existing: [] }))).toMatchObject({ x: 0, y: 0 });
  });

  it("is drawn above an index given for the deleted elements the space had", () => {
    const existing = [{ data: { x: 0, y: 0, width: 10, height: 10, index: "a2" } }];
    expect(data(buildCardCopy(source, { existing, after: "a7" })).index > "a7").toBe(true);
    expect(data(buildCardCopy(source, { existing, after: "a1" })).index > "a2").toBe(true);
    expect(data(buildCardCopy(source, { existing: [], after: null })).index).toBe("a0");
  });

  it("refuses an embed: a board's embed is its own (2026-12-10)", () => {
    const embed = buildEmbed({ url: "https://example.com/a", title: "A", x: 0, y: 0, index: "a0" });
    expect(() => buildCardCopy(embed, { existing: [] })).toThrow();
  });

  it("refuses anything that is not a card", () => {
    expect(() => buildCardCopy(buildFrame({ name: "f", x: 0, y: 0, width: 1, height: 1, index: "a0" }), { existing: [] })).toThrow();
    expect(() => buildCardCopy(buildImage({ fileId: "f", title: "t", x: 0, y: 0, width: 1, height: 1, index: "a0" }), { existing: [] })).toThrow();
  });
});

describe("openTarget", () => {
  const card = { status: "ok" as const, id: "a", spaceId: "s1", spaceName: "A", kind: "sticky" as const, label: "卡" };
  const placements = [{ id: "a", spaceId: "s1", spaceName: "A" }, { id: "b", spaceId: "s2", spaceName: "B" }];

  it("opens an element in its space, and a space as itself", () => {
    expect(openTarget(card, "s9")).toEqual({ spaceId: "s1", elementId: "a" });
    expect(openTarget({ ...card, id: "s5", spaceId: "s5", kind: "space" }, "s1")).toEqual({ spaceId: "s5" });
  });

  it("opens a shared card's copy in the current space, else its first copy", () => {
    expect(openTarget({ ...card, placements }, "s2")).toEqual({ spaceId: "s2", elementId: "b" });
    expect(openTarget({ ...card, placements }, "s9")).toEqual({ spaceId: "s1", elementId: "a" });
    // a deleted copy's stand-in
    expect(openTarget({ ...card, id: "gone", spaceId: "s2", placements: placements.slice(1) })).toEqual({ spaceId: "s2", elementId: "b" });
  });
});
