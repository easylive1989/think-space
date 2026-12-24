import { describe, it, expect } from "vitest";
import { articleOf, boardOf, pageOf, CARD_LINK_PREFIX, cardData, isEmbed, filesForScene, fromRecord, hasForeignImage, isCard, sortForScene, toInput } from "../src/canvas/element-mapping";
import { newCard, newEmbed } from "../src/canvas/new-card";

describe("element mapping", () => {
  const embeddable = (link: string | null, customData?: Record<string, unknown>) =>
    ({ id: "emb", type: "embeddable", version: 1, isDeleted: false, index: "a0", link, ...(customData ? { customData } : {}) }) as any;

  it("tells embedded pages apart from cards", () => {
    expect(isEmbed(embeddable("https://youtu.be/dQw4w9WgXcQ"))).toBe(true);
    expect(isEmbed(embeddable("thinkspace://card/emb"))).toBe(false);
    expect(isEmbed(embeddable(null))).toBe(false);
    expect(isEmbed(embeddable("javascript:alert(1)"))).toBe(false);
    expect(isEmbed({ ...embeddable("https://example.com"), type: "rectangle" })).toBe(false);
  });

  it("makes a new embed centred where asked", () => {
    const e = newEmbed({ url: "https://youtu.be/dQw4w9WgXcQ", title: "訪談" }, { x: 0, y: 0 }) as any;
    expect(e).toMatchObject({ type: "embeddable", x: -240, y: -160, link: "https://youtu.be/dQw4w9WgXcQ", customData: { title: "訪談" }, index: null });
    expect(toInput(e)).toMatchObject({ kind: "embed", text: "訪談\nhttps://youtu.be/dQw4w9WgXcQ" });
  });

  it("saves an embed with its title and link as searchable text", () => {
    const input = toInput(embeddable("https://youtu.be/dQw4w9WgXcQ", { title: "作者訪談" }));
    expect(input).toMatchObject({ id: "emb", kind: "embed", text: "作者訪談\nhttps://youtu.be/dQw4w9WgXcQ" });
    expect(toInput(embeddable("https://example.com/")).text).toBe("https://example.com/");
    const back = fromRecord({ ...input, spaceId: "s1", version: 1, updatedAt: 1 }) as any;
    expect(back).toMatchObject({ link: "https://youtu.be/dQw4w9WgXcQ", customData: { title: "作者訪談" } });
  });

  it("strips card text out of data and puts it back on load", () => {
    const card = { ...newCard("sticky", { x: 0, y: 0 }), customData: { kind: "sticky", text: "# 標題\n[[a1|另一張]]" } } as any;
    const input = toInput(card);
    expect(input).toMatchObject({ id: card.id, kind: "sticky", text: "# 標題\n[[a1|另一張]]" });
    expect((input.data as any).customData).toEqual({ kind: "sticky" });
    const back = fromRecord({ ...input, spaceId: "s1", version: 1, updatedAt: 1 }) as any;
    expect(back.customData).toEqual({ kind: "sticky", text: "# 標題\n[[a1|另一張]]" });
    expect(back.link).toBe(`${CARD_LINK_PREFIX}${card.id}`);
  });

  it("reads a text card left from before they were gone as a sticky note, and saves it as one", () => {
    const card = { ...newCard("sticky", { x: 0, y: 0 }), customData: { kind: "markdown", text: "# 舊的", fontSize: 18 } } as any;
    expect(cardData(card)).toEqual({ kind: "sticky", text: "# 舊的", fontSize: 18 });
    expect(toInput(card)).toMatchObject({ kind: "sticky", data: { customData: { kind: "sticky", fontSize: 18 } } });
    const back = fromRecord({ id: card.id, kind: "markdown", text: "# 舊的", data: { ...card, customData: { kind: "markdown" } }, spaceId: "s1", version: 1, updatedAt: 1 });
    expect(cardData(back)).toEqual({ kind: "sticky", text: "# 舊的" });
  });

  it("reads and saves a rectangle, ellipse or plain text card as the sticky note it became", () => {
    const card = { ...newCard("sticky", { x: 0, y: 0 }), backgroundColor: "transparent", customData: { kind: "sticky", text: "框", shape: "ellipse", fill: "#caffbf" } } as any;
    expect(cardData(card)).toEqual({ kind: "sticky", text: "框", textAlign: "center", verticalAlign: "middle" });
    const input = toInput(card);
    expect((input.data as any).customData).toEqual({ kind: "sticky", textAlign: "center", verticalAlign: "middle" });
    expect((input.data as any).backgroundColor).toBe("#caffbf");
    const plain = toInput({ ...card, customData: { kind: "sticky", text: "字", shape: "text" } });
    expect((plain.data as any).customData).toEqual({ kind: "sticky" });
    expect((plain.data as any).backgroundColor).toBe("#ffffff");
    const old = fromRecord({ id: card.id, kind: "sticky", text: "框", data: { ...card, customData: { kind: "sticky", shape: "rectangle", verticalAlign: "top" } }, spaceId: "s", version: 1, updatedAt: 0 } as any);
    expect(cardData(old)).toEqual({ kind: "sticky", text: "框", textAlign: "center" });
    expect(old.backgroundColor).toBe("#ffffff");
  });

  it("keeps a card's font size in data and reads it back", () => {
    const card = { ...newCard("sticky", { x: 0, y: 0 }), customData: { kind: "sticky", text: "大字", fontSize: 24 } } as any;
    const input = toInput(card);
    expect((input.data as any).customData).toEqual({ kind: "sticky", fontSize: 24 });
    const back = fromRecord({ ...input, spaceId: "s1", version: 1, updatedAt: 1 }) as any;
    expect(cardData(back)).toEqual({ kind: "sticky", text: "大字", fontSize: 24 });
  });

  it("gives cards without a valid font size the default one", () => {
    const card = (fontSize: unknown) => ({ ...newCard("sticky", { x: 0, y: 0 }), customData: { kind: "sticky", text: "", fontSize } }) as any;
    expect(cardData(card(undefined))).toEqual({ kind: "sticky", text: "" });
    expect((toInput(card("huge")).data as any).customData).toEqual({ kind: "sticky" });
    expect((toInput(card(-3)).data as any).customData).toEqual({ kind: "sticky" });
  });

  it("keeps a card's text alignment through a save and reload", () => {
    const card = { ...newCard("sticky", { x: 0, y: 0 }), customData: { kind: "sticky", text: "置中", textAlign: "center", verticalAlign: "bottom" } } as any;
    const input = toInput(card);
    expect((input.data as any).customData).toEqual({ kind: "sticky", textAlign: "center", verticalAlign: "bottom" });
    const back = fromRecord({ ...input, spaceId: "s1", version: 1, updatedAt: 1 }) as any;
    expect(cardData(back)).toEqual({ kind: "sticky", text: "置中", textAlign: "center", verticalAlign: "bottom" });
  });

  it("drops alignments that are invalid or the card's default", () => {
    const card = (customData: Record<string, unknown>) => ({ ...newCard("sticky", { x: 0, y: 0 }), customData: { kind: "sticky", text: "", ...customData } }) as any;
    expect(cardData(card({ textAlign: "justify", verticalAlign: "center" }))).toEqual({ kind: "sticky", text: "" });
    expect(cardData(card({ textAlign: "left", verticalAlign: "top" }))).toEqual({ kind: "sticky", text: "" });
  });

  it("uses the record text as the frame name", () => {
    const frame = { id: "f1", type: "frame", name: "舊名", index: "a0" } as any;
    expect(toInput(frame)).toMatchObject({ kind: "frame", text: "舊名" });
    expect((fromRecord({ id: "f1", spaceId: "s", kind: "frame", text: "新名字", data: frame, version: 1, updatedAt: 1 }) as any).name)
      .toBe("新名字");
  });

  it("keeps shapes untouched and indexes text elements", () => {
    const arrow = { id: "a", type: "arrow", startBinding: { elementId: "c1" } } as any;
    expect(toInput(arrow)).toEqual({ id: "a", kind: "shape", text: "", data: arrow });
    expect(toInput({ id: "t", type: "text", text: "手寫標註" } as any)).toMatchObject({ kind: "shape", text: "手寫標註" });
    expect(toInput({ id: "i", type: "image", customData: { title: "書頁" } } as any)).toMatchObject({ kind: "image", text: "書頁" });
  });

  it("creates centred cards with the right size and colour", () => {
    const s = newCard("sticky", { x: 100, y: 100 });
    expect(s).toMatchObject({ type: "embeddable", x: 0, y: 0, width: 200, height: 200, backgroundColor: "#fff3a3", isDeleted: false });
    expect(cardData(s)).toEqual({ kind: "sticky", text: "" });
    expect(isCard(s)).toBe(true);
    expect(isCard({ type: "embeddable", link: "https://youtube.com" })).toBe(false);
    expect(newCard("sticky", { x: 0, y: 0 }).id).not.toBe(s.id);
  });

  it("stores images as saved and keeps the title as text", () => {
    const img = { id: "i1", type: "image", fileId: "f1", status: "pending", customData: { title: "書頁" } } as any;
    expect(toInput(img)).toMatchObject({ kind: "image", text: "書頁", data: { status: "saved", fileId: "f1" } });
  });

  it("lists each image file once as a same-origin url", () => {
    const els = [{ id: "a", type: "image", fileId: "f1" }, { id: "b", type: "image", fileId: "f1" },
      { id: "c", type: "image", fileId: null }, { id: "d", type: "rectangle" }] as any[];
    expect(filesForScene(els)).toEqual([{ id: "f1", mimeType: "image/webp", dataURL: "/api/files/f1/display", created: 0 }]);
  });

  it("sorts by fractional index", () => {
    const els = [{ id: "b", index: "a2" }, { id: "a", index: "a1" }, { id: "c", index: "a1" }] as any[];
    expect(sortForScene(els).map(e => e.id)).toEqual(["a", "c", "b"]);
  });

  it("puts a live element before a deleted one at the same index (Excalidraw renumbers the later one)", () => {
    // the server gives a new element an index only a deleted element here still has: moving that one shows nothing
    // and saves nothing, while moving the new one would write it back as this tab's change
    const els = [{ id: "a", index: "a1", isDeleted: true }, { id: "z", index: "a1", isDeleted: false }, { id: "b", index: "a2" }] as any[];
    expect(sortForScene(els).map(e => e.id)).toEqual(["z", "a", "b"]);
  });

  it("spots pasted images whose files never went through this server", () => {
    const image = (fileId: unknown) => ({ id: "i", type: "image", fileId }) as any;
    expect(hasForeignImage([image("AbCdEfGhIjKlMnOpQrSt_-")])).toBe(false);
    expect(hasForeignImage([{ id: "r", type: "rectangle" } as any])).toBe(false);
    // excalidraw.com and other tabs name files by a 40-character hash and carry them as data URLs
    expect(hasForeignImage([image("a".repeat(40))])).toBe(true);
    expect(hasForeignImage([image(null)])).toBe(true);
    expect(hasForeignImage(undefined)).toBe(false);
  });
});

describe("board cards (白板卡) on the canvas", () => {
  it("are no editable card, and save as nothing but their space", async () => {
    const { buildBoardCard } = await import("@think/shared");
    const input = buildBoardCard({ spaceId: "x1", x: 0, y: 0, index: "a0" });
    const el = fromRecord({ ...input, version: 1, updatedAt: 0, spaceId: "s" } as any);
    expect(isCard(el)).toBe(true);
    expect(cardData(el)).toBeNull();
    expect(boardOf(el)).toBe("x1");
    expect(toInput({ ...el, customData: { kind: "board", space: "x1", text: "偷放" } } as any))
      .toMatchObject({ id: input.id, kind: "board", text: "[[x1|]]", data: { customData: { kind: "board", space: "x1" } } });
    expect(boardOf({ ...el, customData: { kind: "sticky" } } as any)).toBeUndefined();
  });
});

describe("article cards (文章卡) on the canvas", () => {
  it("are no editable card, and save as nothing but their article", async () => {
    const { buildArticleCard } = await import("@think/shared");
    const input = buildArticleCard({ articleId: "a1", x: 0, y: 0, index: "a0" });
    const el = fromRecord({ ...input, version: 1, updatedAt: 0, spaceId: "s" } as any);
    expect(isCard(el)).toBe(true);
    expect(cardData(el)).toBeNull();
    expect(articleOf(el)).toBe("a1");
    expect(boardOf(el)).toBeUndefined();
    expect(toInput({ ...el, customData: { kind: "reading", article: "a1", text: "偷放" } } as any))
      .toMatchObject({ id: input.id, kind: "reading", text: "[[a1|]]", data: { customData: { kind: "reading", article: "a1" } } });
    expect(articleOf({ ...el, customData: { kind: "sticky" } } as any)).toBeUndefined();
  });
});

describe("page cards (互動頁卡) on the canvas", () => {
  it("are no editable card, and save as their page, name and cover", async () => {
    const { buildPageCard } = await import("@think/shared");
    const input = buildPageCard({ pageId: "pg1", title: "火箭引擎", x: 0, y: 0, index: "a0" });
    const el = fromRecord({ ...input, version: 1, updatedAt: 0, spaceId: "s" } as any);
    expect(isCard(el)).toBe(true);
    expect(cardData(el)).toBeNull();
    expect(boardOf(el)).toBeUndefined();
    expect(pageOf(el)).toEqual({ page: "pg1", title: "火箭引擎" });
    expect(toInput({ ...el, customData: { kind: "page", page: "pg1", title: "火箭引擎", text: "偷放" } } as any))
      .toMatchObject({ id: input.id, kind: "page", text: "火箭引擎", data: { customData: { kind: "page", page: "pg1", title: "火箭引擎" } } });
    expect(pageOf({ ...el, customData: { kind: "sticky" } } as any)).toBeUndefined();
  });

  it("keeps a sticky note's title in its customData, shown and saved (便利貼的標題)", () => {
    const el = { id: "c1", type: "embeddable", version: 1, isDeleted: false, index: "a0", link: `${CARD_LINK_PREFIX}c1`,
      customData: { kind: "sticky", text: "內文", title: " 複利效應 " } } as any;
    expect(cardData(el)).toMatchObject({ kind: "sticky", text: "內文", title: "複利效應" });
    expect(toInput(el)).toMatchObject({ kind: "sticky", text: "內文", data: { customData: { kind: "sticky", title: "複利效應" } } });
    const plain = { ...el, customData: { kind: "sticky", text: "內文" } };
    expect(cardData(plain)).not.toHaveProperty("title");
    expect((toInput(plain).data as any).customData).toEqual({ kind: "sticky" });
  });
});
