import { describe, expect, it } from "vitest";
import { askWithin, describeNamed, describeWithin } from "../../src/domain/ask-within";

// 讀書 › 原子習慣 › 細節; 工作
const parents: Record<string, string | null> = { read: null, atomic: "read", detail: "atomic", work: null };
const folders: Record<string, string | null> = { a1: "detail", a2: "work", a3: null };
const look = {
  articleFolder: (id: string) => (id in folders ? folders[id] : undefined),
  folderParent: (id: string) => (id in parents ? parents[id] : undefined),
  elementSpace: (id: string) => (id === "card1" ? "s9" : undefined),
};

describe("問 AI's scope", () => {
  it("lets in what the question names, whatever the scope (an inbox article too: the one read under the dialog)", () => {
    const w = askWithin({ folders: ["work"] }, look, ["a1", "s1", "b1", "card1", "h1", "inbox"]);
    expect([w.article("a1"), w.space("s1"), w.book("b1"), w.space("s9"), w.named("h1"), w.article("inbox")]).toEqual([true, true, true, true, true, true]);
    // what it does not name stays out; an inbox article not named never comes in
    expect([w.article("a3"), w.space("s2"), w.book("b2"), w.named("h2")]).toEqual([false, false, false, false]);
    expect(askWithin(undefined, look, ["a1"]).article("inbox")).toBe(false);
  });

  it("tells the model what each thing named is and the tool that reads it", () => {
    const said = describeNamed([
      { id: "b1", is: "book" }, { id: "p1", is: "paper" }, { id: "a1", is: "article" },
      { id: "s1", is: "space" }, { id: "c1", is: "card" }, { id: "h1", is: "highlight" }, { id: "gone" },
    ]);
    expect(said.split("\n")).toEqual([
      "使用者指定的（不受範圍限制，先讀它們）：",
      "- b1：書，用 read_book 讀",
      "- p1：紙本書（沒有電子書檔），用 read_highlights 讀它的畫線",
      "- a1：文章，用 read_other_article 讀",
      "- s1：白板，用 read_other_space 讀",
      "- c1：卡片，用 lookup 查",
      "- h1：畫線，用 lookup 查",
      "- gone",
    ]);
    expect(describeNamed([])).toBe("");
  });

  it("is everything when none is given", () => {
    const w = askWithin(undefined, look);
    expect([w.article("a1"), w.article("a3"), w.space("s"), w.book("b"), w.highlight(undefined)]).toEqual([true, true, true, true, true]);
    // not in 文件 (the inbox, or none): never
    expect(w.article("inbox")).toBe(false);
  });

  it("takes a folder with the folders under it, and 未分類 as null", () => {
    const w = askWithin({ folders: ["read"] }, look);
    expect([w.article("a1"), w.article("a2"), w.article("a3")]).toEqual([true, false, false]);
    expect(askWithin({ folders: [null] }, look).article("a3")).toBe(true);
    expect(askWithin({ folders: [null] }, look).article("a1")).toBe(false);
    // a kind not named is out
    expect([w.space("s"), w.book("b"), w.highlight(undefined)]).toEqual([false, false, false]);
  });

  it("takes all whiteboards or books, or some", () => {
    const w = askWithin({ spaces: ["s1"], books: "all" }, look);
    expect([w.space("s1"), w.space("s2"), w.book("b9"), w.article("a1")]).toEqual([true, false, true, false]);
    expect(askWithin({ books: ["b1"] }, look).book("b2")).toBe(false);
  });

  it("puts a highlight with its book or article, and one typed by hand with the books", () => {
    const w = askWithin({ folders: ["work"], books: ["b1"] }, look);
    expect(w.highlight({ kind: "book", id: "b1" })).toBe(true);
    expect(w.highlight({ kind: "book", id: "b2" })).toBe(false);
    expect(w.highlight({ kind: "article", id: "a2" })).toBe(true);
    expect(w.highlight({ kind: "article", id: "a1" })).toBe(false);
    expect(w.highlight(undefined)).toBe(true);
    expect(askWithin({ folders: ["work"] }, look).highlight(undefined)).toBe(false);
  });

  it("is told to the model in words", () => {
    const names = { folder: (id: string) => ({ read: "讀書" } as Record<string, string>)[id], space: (id: string) => `白板${id}`, book: () => undefined };
    expect(describeWithin(undefined, names)).toBe("範圍：全部（文件、白板、書與畫線；收件匣不算）。");
    expect(describeWithin({ folders: ["read", null], spaces: "all", books: ["gone"] }, names)).toBe(
      "範圍：只能用這些地方的內容回答，範圍外的工具會拒絕。\n- 文件的資料夾（含子資料夾）：讀書、未分類\n- 白板：全部\n- 書與畫線：1 本書",
    );
  });
});
