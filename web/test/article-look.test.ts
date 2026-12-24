import { describe, it, expect } from "vitest";
import { readAgentSize, readArticleSize, saveAgentSize, saveArticleSize } from "../src/reader/article-look";

const store = (initial: Record<string, string> = {}) => {
  const items = new Map(Object.entries(initial));
  return { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), items };
};

describe("readArticleSize / saveArticleSize", () => {
  it("starts at 100%", () => {
    expect(readArticleSize(store())).toBe(100);
  });

  it("keeps the reader's choice on this device, apart from the EPUBs'", () => {
    const s = store({ "think.epubLook": JSON.stringify({ fontSize: 200, theme: "dark" }) });
    expect(readArticleSize(s)).toBe(100);
    saveArticleSize(s, 135);
    expect(readArticleSize(s)).toBe(135);
  });

  it("forgets what it cannot use", () => {
    expect(readArticleSize(store({ "think.articleFontSize": "{not json" }))).toBe(100);
    expect(readArticleSize(store({ "think.articleFontSize": "9999" }))).toBe(100);
  });

  it("does without storage (a private window)", () => {
    const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(readArticleSize(broken)).toBe(100);
    expect(() => saveArticleSize(broken, 120)).not.toThrow();
    expect(readArticleSize(null)).toBe(100);
  });
});

describe("readAgentSize / saveAgentSize", () => {
  it("starts at 100%, kept on this device apart from the article's", () => {
    const s = store({ "think.articleFontSize": "200" });
    expect(readAgentSize(s)).toBe(100);
    saveAgentSize(s, 150);
    expect(readAgentSize(s)).toBe(150);
    expect(readArticleSize(s)).toBe(200);
  });

  it("forgets what it cannot use, and does without storage", () => {
    expect(readAgentSize(store({ "think.agentFontSize": "9999" }))).toBe(100);
    const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(readAgentSize(broken)).toBe(100);
    expect(() => saveAgentSize(broken, 120)).not.toThrow();
  });
});
