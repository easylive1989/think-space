import { describe, it, expect } from "vitest";
import { buildArrow, buildArticleCard, buildBoardCard, buildCard, buildEmbed, buildFrame, buildHighlightCard, buildImage, buildPageCard } from "../src/elements";
import { excalidrawFile, exportElements, wrapText } from "../src/export-canvas";
import type { ElementRecord } from "../src/model";

const rec = (input: { id: string; kind: any; text: string; data: unknown }): ElementRecord => ({ ...input, spaceId: "s1", version: 1, updatedAt: 1 });
const d = (el: unknown) => el as Record<string, any>;

describe("exportElements", () => {
  it("turns a sticky note into a rounded rectangle with its words bound inside, keeping its id, place and paper", () => {
    const card = buildCard({ kind: "sticky", text: "想法 [[a1|一篇]] 和 {{red|紅字}}", x: 10, y: 20, width: 200, height: 150, color: "#caffbf", index: "a0" });
    const { elements } = exportElements([rec(card)], { boardName: () => undefined, image: () => undefined });
    const [box, text] = elements.map(d);
    expect(box).toMatchObject({ id: card.id, type: "rectangle", x: 10, y: 20, width: 200, height: 150, backgroundColor: "#caffbf", link: null, roundness: { type: 3 } });
    expect(box!.customData).toBeUndefined();
    expect(box!.boundElements).toEqual([{ id: `${card.id}-text`, type: "text" }]);
    expect(text).toMatchObject({ id: `${card.id}-text`, type: "text", containerId: card.id, originalText: "想法 一篇 和 紅字", textAlign: "left", verticalAlign: "top" });
  });

  it("keeps the arrows bound to a card that became a rectangle", () => {
    const a = buildCard({ kind: "sticky", text: "A", x: 0, y: 0, index: "a0" });
    const b = buildCard({ kind: "sticky", text: "B", x: 400, y: 0, index: "a1" });
    const { arrow, from, to } = buildArrow({ from: a, to: b, index: "a2" });
    const { elements } = exportElements([rec(from), rec(to), rec(arrow)], { boardName: () => undefined, image: () => undefined });
    const box = d(elements.find((e) => d(e).id === a.id));
    expect(box.boundElements).toEqual(expect.arrayContaining([{ id: arrow.id, type: "arrow" }, { id: `${a.id}-text`, type: "text" }]));
    expect(d(elements.find((e) => d(e).id === arrow.id)).startBinding.elementId).toBe(a.id);
  });

  it("writes a highlight card in its colour, an embed with its address as the link, a board card with its board's name", () => {
    const quote = buildHighlightCard({ id: "h1", quote: "一段話", color: "blue", doc: { kind: "book", id: "b1" } }, "原子習慣 p.3", { existing: [] });
    const embed = buildEmbed({ url: "https://example.com/a", title: "例子", x: 0, y: 0, index: "a1" });
    const board = buildBoardCard({ spaceId: "s9", x: 0, y: 0, index: "a2" });
    const gone = buildBoardCard({ spaceId: "s8", x: 0, y: 0, index: "a3" });
    const { elements } = exportElements([rec(quote), rec(embed), rec(board), rec(gone)], { boardName: (id) => (id === "s9" ? "另一個白板" : undefined), image: () => undefined });
    const byId = (id: string) => d(elements.find((e) => d(e).id === id));
    expect(byId(quote.id).backgroundColor).toBe("#a0c4ff");
    expect(byId(`${quote.id}-text`).text).toBe("一段話\n\n— 原子習慣 p.3");
    expect(byId(embed.id).link).toBe("https://example.com/a");
    expect(byId(`${embed.id}-text`).text).toContain("https://example.com/a");
    expect(byId(`${board.id}-text`).text).toBe("白板：另一個白板");
    expect(byId(`${gone.id}-text`).text).toBe("白板：找不到這個白板");
  });

  it("writes a page card as its name, linked to its file in the zip when there", () => {
    const page = buildPageCard({ pageId: "pg1", title: "火箭引擎", x: 0, y: 0, index: "a0" });
    const gone = buildPageCard({ pageId: "pg2", title: "不見了", x: 0, y: 0, index: "a1" });
    const { elements } = exportElements([rec(page), rec(gone)], {
      boardName: () => undefined, image: () => undefined, page: (id) => (id === "pg1" ? "../互動頁/火箭引擎.html" : undefined),
    });
    const byId = (id: string) => d(elements.find((e) => d(e).id === id));
    expect(byId(page.id)).toMatchObject({ type: "rectangle", link: "../互動頁/火箭引擎.html", backgroundColor: "#ffffff" });
    expect(byId(`${page.id}-text`).text).toBe("互動頁：火箭引擎");
    expect(byId(gone.id).link).toBeNull();
  });

  it("writes an article card as its article's title, linked to its file in the zip when there", () => {
    const card = buildArticleCard({ articleId: "a1", x: 0, y: 0, index: "a0" });
    const gone = buildArticleCard({ articleId: "a2", x: 0, y: 0, index: "a1" });
    const { elements } = exportElements([rec(card), rec(gone)], {
      boardName: () => undefined, image: () => undefined,
      article: (id) => (id === "a1" ? { title: "一篇筆記", path: "../文章/未分類/一篇筆記.md" } : undefined),
    });
    const byId = (id: string) => d(elements.find((e) => d(e).id === id));
    expect(byId(card.id)).toMatchObject({ type: "rectangle", link: "../文章/未分類/一篇筆記.md", backgroundColor: "#ffffff" });
    expect(byId(`${card.id}-text`).text).toBe("文章：一篇筆記");
    expect(byId(gone.id).link).toBeNull();
    expect(byId(`${gone.id}-text`).text).toBe("文章：找不到這篇文章");
  });

  it("keeps frames and images as they are, and puts the images it has into files", () => {
    const frame = buildFrame({ name: "框", x: 0, y: 0, width: 500, height: 500, index: "a0" });
    const img = buildImage({ fileId: "f1", title: "圖", x: 0, y: 0, width: 10, height: 10, index: "a1" });
    const other = buildImage({ fileId: "f2", title: "圖", x: 0, y: 0, width: 10, height: 10, index: "a2" });
    const { elements, files } = exportElements([rec(other), rec(img), rec(frame)], {
      boardName: () => undefined, image: (id) => (id === "f1" ? { mimeType: "image/webp", dataURL: "data:image/webp;base64,AAAA" } : undefined),
    });
    expect(elements.map((e) => d(e).id)).toEqual([frame.id, img.id, other.id]);
    expect(d(elements[0])).toEqual(frame.data);
    expect(files).toEqual({ f1: { id: "f1", mimeType: "image/webp", dataURL: "data:image/webp;base64,AAAA", created: expect.any(Number) } });
  });
});

describe("wrapText", () => {
  it("breaks Chinese anywhere and English between words, to fit the width", () => {
    expect(wrapText("一二三四五六七八九十", 50, 10)).toBe("一二三四五\n六七八九十");
    expect(wrapText("hello world again", 60, 10)).toBe("hello\nworld\nagain");
    expect(wrapText("短\n\n第二段", 100, 10)).toBe("短\n\n第二段");
  });
  it("leaves a word longer than the width on its own line", () => {
    expect(wrapText("a supercalifragilistic b", 50, 10)).toBe("a\nsupercalifragilistic\nb");
  });
});

describe("excalidrawFile", () => {
  it("is an Excalidraw file", () => {
    const file = JSON.parse(excalidrawFile({ elements: [], files: {} }, "https://paul.thinkspace.page"));
    expect(file).toMatchObject({ type: "excalidraw", version: 2, elements: [], files: {}, appState: { viewBackgroundColor: "#ffffff" }, source: "https://paul.thinkspace.page" });
  });
});
