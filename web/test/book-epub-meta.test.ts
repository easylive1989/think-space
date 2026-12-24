import { describe, it, expect } from "vitest";
import { contributorNames, coverSize, languageText } from "../src/books/epub-meta";

describe("languageText", () => {
  it("reads a title given as text, on one line", () => {
    expect(languageText("  快思\n慢想 ")).toBe("快思 慢想");
  });

  it("reads a title given in several languages by the book's own (the first)", () => {
    expect(languageText({ ja: "草枕", en: "Kusamakura" })).toBe("草枕");
  });

  it("is empty when there is none", () => {
    expect(languageText(undefined)).toBe("");
    expect(languageText(null)).toBe("");
    expect(languageText({})).toBe("");
  });
});

describe("contributorNames", () => {
  it("reads one author, as text or as a contributor", () => {
    expect(contributorNames("康納曼")).toBe("康納曼");
    expect(contributorNames({ name: "Daniel Kahneman", role: ["aut"] })).toBe("Daniel Kahneman");
    expect(contributorNames({ name: { "zh-TW": "夏目漱石", en: "Natsume Soseki" } })).toBe("夏目漱石");
  });

  it("joins several, leaving out the nameless and the repeated", () => {
    expect(contributorNames([{ name: "康納曼" }, "特沃斯基", { name: "" }, { name: "康納曼" }])).toBe("康納曼、特沃斯基");
  });

  it("is empty when there is none", () => {
    expect(contributorNames(undefined)).toBe("");
    expect(contributorNames([])).toBe("");
  });
});

describe("coverSize", () => {
  it("draws a large cover 600 wide, keeping its shape", () => {
    expect(coverSize(1600, 2400)).toEqual({ width: 600, height: 900 });
  });

  it("does not enlarge a small one", () => {
    expect(coverSize(300, 450)).toEqual({ width: 300, height: 450 });
  });

  it("keeps a very tall one within 1200", () => {
    expect(coverSize(600, 6000)).toEqual({ width: 120, height: 1200 });
  });

  it("has no size for an image without one", () => {
    expect(coverSize(0, 100)).toBeUndefined();
    expect(coverSize(100, 0)).toBeUndefined();
  });
});
