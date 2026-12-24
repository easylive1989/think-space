import { describe, it, expect } from "vitest";
import { indexText, normalizeWithMap, queryTerms } from "../src/search/normalize";

describe("search normalization", () => {
  it("folds traditional and simplified to the same string", () => {
    expect(normalizeWithMap("認知偏誤").norm).toBe(normalizeWithMap("认知偏误").norm);
    expect(normalizeWithMap("頭髮乾燥").norm).toBe("头发干燥");
  });

  it("lowercases and drops markdown escapes and markers, keeping a position map", () => {
    const n = normalizeWithMap("A\\*b 認");
    expect(n.norm).toBe("ab 认");
    expect(n.map).toEqual([0, 3, 4, 5]);
    expect(normalizeWithMap("# 認知**偏誤**\n> 引用 `碼` ~~刪~~ _斜_").norm).toBe(" 认知偏误\n 引用 码 删 斜");
  });

  it("converts each character on its own, whatever surrounds it", () => {
    expect(normalizeWithMap("著名").norm).toBe(normalizeWithMap("著").norm + normalizeWithMap("名").norm);
    expect(normalizeWithMap("乾隆").norm[0]).toBe(normalizeWithMap("乾").norm);
    expect(normalizeWithMap("的著名研究").norm).toContain(normalizeWithMap("的著").norm);
  });

  it("folds full-width letters and non-ASCII case", () => {
    expect(normalizeWithMap("Ａｐｐｌｅ").norm).toBe("apple");
    expect(normalizeWithMap("CAFÉ").norm).toBe("café");
  });

  it("keeps surrogate pairs whole", () => {
    const n = normalizeWithMap("🧠認");
    expect(n.norm).toBe("🧠认");
    expect(n.map).toEqual([0, 1, 2]);
  });

  it("removes mentions from indexed text", () => {
    expect(indexText("看 [[h1|秘密卡]] 的說法")).toBe("看  的说法");
  });

  it("removes color markers from indexed text but keeps the words", () => {
    expect(indexText("{{red|股票市場}}表現")).toBe("股票市场表现");
    expect(indexText("=={yellow}{{red|股票}}市場==表現")).toBe("股票市场表现");
  });

  it("splits queries into normalized terms", () => {
    expect(queryTerms("  認知   偏誤 認知 ")).toEqual(["认知", "偏误"]);
    expect(queryTerms("a b c d e f g h i j")).toHaveLength(8);
    expect(queryTerms("   ")).toEqual([]);
  });
});
