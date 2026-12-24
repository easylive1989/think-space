import { describe, it, expect } from "vitest";
import { buildLoopChart, buildLoopLink, buildLoopNode, type ArticleRecord, type FeedGroupRecord, type FeedRecord, type HighlightRecord } from "@think/shared";
import {
  articleMarkdown, exportFileName, feedsOpml, highlightsMarkdown, looseCardsMarkdown, loopDiagramMarkdown, mindMapMarkdown, relativePath, safeName, PathBook, readme,
} from "../../src/domain/export";

const article = (over: Partial<ArticleRecord> = {}): ArticleRecord => ({
  id: "a1", title: "標題", body: "內文", version: 1, createdAt: Date.UTC(2026, 10, 1), updatedAt: Date.UTC(2026, 10, 2), ...over,
});

describe("safeName", () => {
  it("drops what a file name may not hold, and trims spaces and dots", () => {
    expect(safeName(' a/b\\c:d*e?f"g<h>i|j ')).toBe("a b c d e f g h i j");
    expect(safeName("..隱藏.")).toBe("隱藏");
    expect(safeName("line\nbreak\ttab")).toBe("line break tab");
  });
  it("is 未命名 when nothing is left, and at most 80 characters", () => {
    expect(safeName("  /// ")).toBe("未命名");
    expect(safeName("")).toBe("未命名");
    expect(safeName("a".repeat(200)).length).toBe(80);
    expect([...safeName("字".repeat(200))].length).toBe(66);
  });
  it("keeps a name within 200 bytes, so it unpacks on any file system", () => {
    const name = safeName("😀".repeat(80));
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(200);
    expect(name).toBe("😀".repeat(50));
  });
  it("keeps clear of the names Windows keeps for itself", () => {
    expect(safeName("CON")).toBe("CON_");
    expect(safeName("nul")).toBe("nul_");
  });
});

describe("PathBook", () => {
  it("numbers a name taken in the same folder, whatever its case", () => {
    const book = new PathBook();
    expect(book.take("文章/未分類", "筆記", ".md")).toBe("文章/未分類/筆記.md");
    expect(book.take("文章/未分類", "筆記", ".md")).toBe("文章/未分類/筆記 (2).md");
    expect(book.take("文章/未分類", "筆記", ".md")).toBe("文章/未分類/筆記 (3).md");
    expect(book.take("文章/其他", "筆記", ".md")).toBe("文章/其他/筆記.md");
    expect(book.take("x", "Note", ".md")).toBe("x/Note.md");
    expect(book.take("x", "note", ".md")).toBe("x/note (2).md");
  });
  it("cleans the name it is given", () => {
    expect(new PathBook().take("白板", "a/b", ".excalidraw")).toBe("白板/a b.excalidraw");
  });
});

describe("relativePath", () => {
  it("walks up from the file's folder", () => {
    expect(relativePath("文章/a/b/x.md", "檔案/f.webp")).toBe("../../../檔案/f.webp");
    expect(relativePath("文章/a/x.md", "文章/a/y.md")).toBe("y.md");
    expect(relativePath("文章/a/x.md", "文章/b/y.md")).toBe("../b/y.md");
  });
  it("writes spaces and brackets so markdown links keep working", () => {
    expect(relativePath("文章/x.md", "文章/a b (2).md")).toBe("a%20b%20%282%29.md");
    expect(relativePath("文章/x.md", "文章/C# 100% [x]?.md")).toBe("C%23%20100%25%20%5Bx%5D%3F.md");
  });
});

describe("articleMarkdown", () => {
  const files = (kind: "image" | "video" | "page", id: string) =>
    (id === "missing" ? undefined : kind === "image" ? `檔案/${id}.webp` : kind === "page" ? `互動頁/${id} 圖.html` : `檔案/${id}.mp4`);
  const docs = (id: string) => ({ a2: "文章/其他/另一篇.md", s1: "白板/白板一.excalidraw" } as Record<string, string>)[id];

  it("starts with front matter of what the article knows", () => {
    const text = articleMarkdown(article({ sourceUrl: "https://x.test/a", publishedOn: "2026-11-03", summary: "說\"明\"" }), "文章/未分類/標題.md", { files, docs });
    expect(text.startsWith("---\n")).toBe(true);
    const front = text.split("---\n")[1];
    expect(front).toContain('title: "標題"\n');
    expect(front).toContain('id: "a1"\n');
    expect(front).toContain('source: "https://x.test/a"\n');
    expect(front).not.toContain("public:");
    expect(front).toContain('published: "2026-11-03"\n');
    expect(front).toContain('summary: "說\\"明\\""\n');
    expect(front).toContain('created: "2026-11-01T00:00:00.000Z"\n');
    expect(front).not.toContain("audio:");
    expect(text.endsWith("內文\n")).toBe(true);
  });

  it("points images and videos at the files in the zip", () => {
    const body = "![圖](/api/files/img1/display) ![小](/api/files/img2/thumb)\n\n![片](/api/videos/vid1) ![沒了](/api/files/missing/display)";
    const text = articleMarkdown(article({ body }), "文章/資料夾/標題.md", { files, docs });
    expect(text).toContain("![圖](../../檔案/img1.webp)");
    expect(text).toContain("![小](../../檔案/img2.webp)");
    expect(text).toContain("![片](../../檔案/vid1.mp4)");
    expect(text).toContain("![沒了](/api/files/missing/display)");
  });

  it("links 互動頁 in the zip, written as pictures on the site, and leaves those not in it", () => {
    const body = "![引擎](/api/pages/pg1) ![有標題](/api/pages/pg2 \"說明\")\n\n![沒了](/api/pages/missing)";
    const text = articleMarkdown(article({ body }), "文章/資料夾/標題.md", { files, docs });
    expect(text).toContain("[引擎](../../互動頁/pg1%20圖.html)");
    expect(text).not.toContain("![引擎]");
    expect(text).toContain("[有標題](../../互動頁/pg2%20圖.html)");
    expect(text).toContain("![沒了](/api/pages/missing)");
  });

  it("names an embedded board by its file, a link into the zip (文章裡的白板)", () => {
    const body = "> [!BOARD] [[s1|]]\n\n> [!BOARD] [[gone|]]";
    const text = articleMarkdown(article({ body }), "文章/資料夾/標題.md", { files, docs });
    expect(text).toContain("> [!BOARD] [白板一](../../白板/白板一.excalidraw)");
    expect(text).toContain("> [!BOARD] \n");
  });

  it("leaves another site's addresses and words that only look like one alone", () => {
    const body = "![別站](https://b.thinkspace.page/api/files/img1/display) 路徑是 x/api/files/img1/display";
    const text = articleMarkdown(article({ body }), "文章/標題.md", { files, docs });
    expect(text).toContain(body);
  });

  it("links mentions of articles and spaces in the zip, and keeps only the words of the others", () => {
    const body = "見 [[a2|另一篇]]、[[s1|白板一]] 和 [[card9|一張卡]]。表格 | [[a2\\|另一篇]] |";
    const text = articleMarkdown(article({ body }), "文章/未分類/標題.md", { files, docs });
    expect(text).toContain("見 [另一篇](../其他/另一篇.md)、[白板一](../../白板/白板一.excalidraw) 和 一張卡。");
    expect(text).toContain("| [另一篇](../其他/另一篇.md) |");
  });

  it("keeps the words of coloured text, and drops the zero-width spaces that kept [[ and {{ apart", () => {
    const text = articleMarkdown(article({ body: "{{red|紅字}} 與 [​[不是提及]] {​{x}}" }), "文章/x.md", { files, docs });
    expect(text).toContain("紅字 與 [[不是提及]] {{x}}");
  });

  it("keeps a quote's color marker, which GitHub and Obsidian read too", () => {
    const text = articleMarkdown(article({ body: "> [!CAUTION]\n> 小心 [[a2|另一篇]]" }), "文章/資料夾/標題.md", { files, docs });
    expect(text).toContain("> [!CAUTION]\n> 小心 [另一篇](../其他/另一篇.md)");
  });
});

describe("highlightsMarkdown", () => {
  const hl = (over: Partial<HighlightRecord>): HighlightRecord => ({
    id: "h", quote: "一段話", color: "yellow", where: "", version: 1, createdAt: Date.UTC(2026, 10, 1), updatedAt: Date.UTC(2026, 10, 1), ...over,
  });
  it("quotes each highlight, with its colour, where and when", () => {
    const text = highlightsMarkdown("原子習慣", [hl({ quote: "第一行\n第二行", where: "p.12" }), hl({ quote: "綠的", color: "green", source: "某本書 p.3" })]);
    expect(text).toContain("# 原子習慣\n");
    expect(text).toContain("> 第一行\n> 第二行\n");
    expect(text).toContain("黃 · p.12 · 2026-11-01");
    expect(text).toContain("綠 · 某本書 p.3 · 2026-11-01");
  });
});

describe("looseCardsMarkdown", () => {
  const links = { files: () => undefined, docs: (id: string) => (id === "a1" ? "文章/讀書/原子習慣.md" : undefined) };
  it("writes each card under its title (「卡片」 without one), its mentions of articles leading into the zip", () => {
    const text = looseCardsMarkdown([
      { kind: "sticky", text: "小改變每天累積，見 [[a1|原子習慣]]", data: { customData: { kind: "sticky", title: "複利 #1" } } },
      { kind: "sticky", text: "沒有標題的卡", data: { customData: { kind: "sticky" } } },
    ], "卡片/沒放進白板.md", links);
    expect(text).toBe([
      "# 沒放進白板的卡片", "", "## 複利 \\#1", "", "小改變每天累積，見 [原子習慣](../文章/讀書/原子習慣.md)", "", "## 卡片", "", "沒有標題的卡", "",
    ].join("\n"));
  });
});

describe("feedsOpml", () => {
  const feed = (id: string, title: string, groupId?: string): FeedRecord => ({ id, url: `https://x.test/${id}.xml`, title, siteUrl: "https://x.test/", groupId, createdAt: 1, updatedAt: 1 });
  const groups: FeedGroupRecord[] = [{ id: "g1", name: "技術 & <新聞>", createdAt: 1, updatedAt: 1 }];
  it("puts grouped subscriptions inside their group, the rest at the top, escaped", () => {
    const text = feedsOpml([feed("f1", "A & B", "g1"), feed("f2", "C")], groups, Date.UTC(2026, 10, 18));
    expect(text).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(text).toContain('<opml version="2.0">');
    expect(text).toMatch(/<outline text="技術 &amp; &lt;新聞&gt;" title="技術 &amp; &lt;新聞&gt;">\s*<outline type="rss" text="A &amp; B" title="A &amp; B" xmlUrl="https:\/\/x.test\/f1.xml" htmlUrl="https:\/\/x.test\/"\/>\s*<\/outline>/);
    expect(text).toContain('<outline type="rss" text="C"');
  });
});

describe("exportFileName and readme", () => {
  it("names the zip by the day in Taipei", () => {
    expect(exportFileName(Date.UTC(2026, 10, 18, 17))).toBe("think-space-2026-11-19.zip");
  });
  it("lists the files that could not be exported", () => {
    expect(readme(Date.UTC(2026, 10, 18), [])).not.toContain("沒有匯出的檔案");
    expect(readme(Date.UTC(2026, 10, 18), ["檔案/x.webp"])).toContain("## 沒有匯出的檔案\n\n- 檔案/x.webp");
  });
});

describe("mindMapMarkdown", () => {
  const node = (id: string, parent: string | null, order: string, text: string) =>
    ({ id, kind: "node" as const, text, data: { type: "mind" as const, parent, order } });
  const links = {
    files: () => undefined,
    docs: (id: string) => (id === "a1" ? "文章/讀書/原子習慣.md" : id === "s9" ? "白板/另一張圖.md" : undefined),
  };

  it("writes the map as a Mermaid mindmap and an outline, mentions leading into the zip", () => {
    const nodes = [
      node("r", null, "a0", "讀書計畫"),
      node("b", "r", "a1", "看 [[a1|原子習慣]]\n第二行"),
      node("c", "b", "a0", "見 [[s9|另一張圖]] 與 [[x1|一張便利貼]]"),
      node("d", "r", "a2", "*重點* `code` #tag"),
    ];
    expect(mindMapMarkdown("讀書計畫", nodes, "白板/讀書計畫.md", links)).toBe([
      "# 讀書計畫",
      "",
      "```mermaid",
      "mindmap",
      '  root("讀書計畫")',
      '    n1["看 原子習慣<br>第二行"]',
      '      n2["見 另一張圖 與 一張便利貼"]',
      '    n3["*重點* #96;code#96; #35;tag"]',
      "```",
      "",
      "- 讀書計畫",
      "  - 看 [原子習慣](../文章/讀書/原子習慣.md)",
      "    第二行",
      "    - 見 [另一張圖](另一張圖.md) 與 一張便利貼",
      "  - \\*重點\\* \\`code\\` \\#tag",
      "",
    ].join("\n"));
  });
});

describe("loopDiagramMarkdown", () => {
  const links = { files: () => undefined, docs: (id: string) => (id === "a1" ? "文章/讀書/原子習慣.md" : undefined) };

  it("writes the diagram as Mermaid, its loops with what they pass, and its variables with the links out of each", () => {
    const items = [
      buildLoopChart({ id: "c", loops: { "l1 l2 l3": { name: "成長引擎", hidden: true } } }),
      buildLoopNode({ id: "r", text: "閱讀量", order: "a0" }),
      buildLoopNode({ id: "i", text: "想法 [[a1|原子習慣]]\n第二行", order: "a1", color: "yellow" }),
      buildLoopNode({ id: "w", text: "*寫作*", order: "a2" }),
      buildLoopNode({ id: "s", text: "", order: "a3" }),
      buildLoopLink({ id: "l1", from: "r", to: "i", order: "a4" }),
      buildLoopLink({ id: "l2", from: "i", to: "w", order: "a5" }),
      buildLoopLink({ id: "l3", from: "w", to: "r", order: "a6" }),
      buildLoopLink({ id: "l4", from: "w", to: "s", order: "a7", sign: "-", delay: true }),
      buildLoopLink({ id: "l5", from: "s", to: "w", order: "a8" }),
    ];
    expect(loopDiagramMarkdown("讀書", items, "白板/讀書.md", links)).toBe([
      "# 讀書",
      "",
      "```mermaid",
      "flowchart LR",
      '  n1["閱讀量"]',
      '  n2["想法 原子習慣<br>第二行"]',
      '  n3["*寫作*"]',
      '  n4[" "]',
      '  n1 -->|"+"| n2',
      '  n2 -->|"+"| n3',
      '  n3 -->|"+"| n1',
      '  n3 -->|"− 延遲"| n4',
      '  n4 -->|"+"| n3',
      "```",
      "",
      "## 迴路",
      "",
      "- B1 調節：\\*寫作\\* → （空白） → \\*寫作\\*",
      "- R1 增強 成長引擎：閱讀量 → 想法 [原子習慣](../文章/讀書/原子習慣.md) → \\*寫作\\* → 閱讀量",
      "",
      "## 變數",
      "",
      "- 閱讀量",
      "  - + → 想法 [原子習慣](../文章/讀書/原子習慣.md)",
      "- 想法 [原子習慣](../文章/讀書/原子習慣.md)",
      "  第二行",
      "  - + → \\*寫作\\*",
      "- \\*寫作\\*",
      "  - + → 閱讀量",
      "  - − 延遲 → （空白）",
      "- （空白）",
      "  - + → \\*寫作\\*",
      "",
    ].join("\n"));
  });

  it("is its name alone with no variable", () => {
    expect(loopDiagramMarkdown("空的", [buildLoopChart({ id: "c" })], "白板/空的.md", links)).toBe("# 空的\n");
  });
});
