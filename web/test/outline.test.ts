import { describe, it, expect } from "vitest";
import { renderMarkdown } from "../src/cards/markdown";
import { outlineOf } from "../src/reader/outline";

describe("outline", () => {
  it("lists headings in order with their level, read as text", () => {
    const md = "# 標題\n內文\n## 第一節 **重點**\n```\n# 不是標題\n```\n### [[x|卡片]] 的 {{red|紅字}}\n####### 太多";
    expect(outlineOf(md)).toEqual([
      { level: 1, text: "標題", index: 0 },
      { level: 2, text: "第一節 重點", index: 1 },
      { level: 3, text: "卡片 的 紅字", index: 2 },
    ]);
  });

  it("reads headings as the article shows them: entities, links and escapes included", () => {
    const md = "## Q&amp;A \\[連結\\](x) 標題\n## [文件](https://x.y) 與 `碼` ##\n## 1. 開始";
    expect(outlineOf(md).map((h) => h.text)).toEqual(["Q&A [連結](x) 標題", "文件 與 碼", "1. 開始"]);
  });

  it("finds headings as the article renders them: C# keeps its #, up to three spaces in front", () => {
    const md = `## C#\n## F# 與 C# ##\n   ### 縮排\n#${String.fromCharCode(0x3000)}全形空白後面\n#不是標題\n    # 四個空白是程式碼`;
    expect(outlineOf(md).map((h) => h.text)).toEqual(["C#", "F# 與 C#", "縮排", "全形空白後面"]);
  });

  it("counts every heading the page has, to find the right one: empty ones, underlined ones, in quotes and lists", () => {
    const md = "# \n## 第一節\n標題\n===\n> ## 引用裡的\n- # 清單裡的\n- 項目\n---\n```\n# 程式碼\n```";
    expect(outlineOf(md)).toEqual([
      { level: 2, text: "第一節", index: 1 },
      { level: 1, text: "標題", index: 2 },
      { level: 2, text: "引用裡的", index: 3 },
      { level: 1, text: "清單裡的", index: 4 },
    ]);
  });

  it.each([
    "# 標題\n內文\n## 第一節 **重點**\n```\n# 不是標題\n```\n### Q&amp;A",
    "    # 程式碼\n\n# \n## C#\n標題\n===\n第二\n---\n> ## 引用\n> ```\n> # 碼\n> ```\n- # 清單\n- 項目\n---\n1. 第一\n===",
    "## 使用者圖示 &#xf007; 的用法\n| 欄 |\n| --- |\n# 表格後面",
    // as the article import writes lists, and what follows them
    "-   intro\n    \n    ### Sub\n\n## After\n- a\n  - b\n    #### deep\n10. ten\n    ### sub\n-   a\n    > ### Q",
    "1. ```bash\n   # 註解\n   ```\n## 下一節\npara\n    - # a\n- a\n\n      # 程式碼\n-  a\n\n   # 標題",
    "> a\n===\n\n> b\n> ===\n\n- c\nd\n===\n\n- e\n---\n第一行\n第二行\n---",
  ])("lists the headings the article view renders, in its order: %s", (md) => {
    const div = document.createElement("div");
    div.innerHTML = renderMarkdown(md);
    const rendered = Array.from(div.querySelectorAll("h1, h2, h3, h4, h5, h6"), (h, index) => ({
      level: Number(h.tagName.slice(1)), text: (h.textContent ?? "").replace(/\n/g, " ").trim(), index,
    }));
    expect(outlineOf(md)).toEqual(rendered.filter((h) => h.text));
  });

  it("reads a long line of spaces quickly", () => {
    const start = performance.now();
    expect(outlineOf(`# a${" ".repeat(20_000)}x`).map((h) => h.text)).toEqual([`a${" ".repeat(20_000)}x`]);
    expect(performance.now() - start).toBeLessThan(100);
  });

  it("has nothing for a body without headings", () => {
    expect(outlineOf("只是一段文字")).toEqual([]);
  });
});
