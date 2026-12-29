import { describe, it, expect, beforeEach } from "vitest";
import type { ElementInput } from "@think/shared";
import { openDb } from "../src/db/open";
import { createServices } from "../src/services";
import type { Services } from "../src/services";
import { createRelationsReader } from "../src/infrastructure/sqlite/relations";
import { buildSnippet, createSearcher, type Searcher } from "../src/search/search";

const sticky = (id: string, text: string): ElementInput => ({ id, kind: "sticky", text, data: { type: "embeddable" } });
const md = (id: string, text: string): ElementInput => ({ id, kind: "sticky", text, data: { type: "embeddable" } });
const arrow = (id: string, from: string, to: string): ElementInput => ({
  id, kind: "shape", text: "", data: { type: "arrow", startBinding: { elementId: from }, endBinding: { elementId: to } },
});
const ids = (r: { elements: { element: { id: string } }[] }) => r.elements.map((e) => e.element.id);

let services: Services; let s: Searcher;
beforeEach(() => {
  const spaceIds = ["pub", "hid", "big"];
  const db = openDb(":memory:");
  services = createServices(db, { now: () => 1000, newId: () => spaceIds.shift()! });
  services.spaces.create("公開書"); services.spaces.create("隱藏書");
  services.canvas.save("pub", { upserts: [sticky("p1", "認知偏誤會讓我們高估自己"), md("p2", "# 系統一\n快速直覺 [[h1|秘密卡]]"), arrow("ar", "p1", "p2")], deletes: [] });
  services.canvas.save("hid", { upserts: [sticky("h1", "秘密卡 偏誤")], deletes: [] });
  s = createSearcher(db, createRelationsReader(db));
});

describe("search", () => {
  it("reads a NUL in the query as a gap, not as an error", () => {
    expect(ids(s.search("認知\0偏誤會讓", "owner", { limit: 10 }))).toEqual(["p1"]);
    expect(s.search("\0", "owner", { limit: 10 }).elements).toEqual([]);
  });

  it("skips Excalidraw's own text, free or inside its shapes, but keeps arrow labels, whichever is saved first", () => {
    const shape = (id: string, type: string): ElementInput => ({ id, kind: "shape", text: "", data: { type } });
    const label = (id: string, containerId: string, text: string): ElementInput => ({
      id, kind: "shape", text, data: { type: "text", containerId },
    });
    services.canvas.save("pub", {
      upserts: [
        label("t-rect", "rect", "框內文字"), shape("rect", "rectangle"),
        shape("dia", "diamond"), label("t-dia", "dia", "框內文字"),
        shape("ell", "ellipse"), label("t-ell", "ell", "框內文字"),
        label("t-arw", "arw", "框內文字"), shape("arw", "arrow"),
        { id: "t-free", kind: "shape", text: "框內文字", data: { type: "text", containerId: null } },
        { id: "t-none", kind: "shape", text: "框內文字", data: { type: "text" } },
      ],
      deletes: [],
    });
    expect(ids(s.search("框內文字", "owner", { limit: 10 }))).toEqual(["t-arw"]);
    expect(ids(s.search("框內", "owner", { limit: 10 }))).toEqual(["t-arw"]);
  });

  it("matches traditional text with a simplified query and highlights the right characters", () => {
    const r = s.search("认知偏误", "owner", { limit: 10 });
    expect(ids(r)).toEqual(["p1"]);
    const { text, highlights } = r.elements[0]!.snippet;
    expect(text.slice(...highlights[0]!)).toBe("認知偏誤");
  });

  it("finds one- and two-character queries", () => {
    expect(ids(s.search("偏", "owner", { limit: 10 })).sort()).toEqual(["h1", "p1"]);
    expect(ids(s.search("直覺", "owner", { limit: 10 }))).toEqual(["p2"]);
  });

  it("finds characters whose conversion depends on the phrase around them", () => {
    services.canvas.save("pub", { upserts: [sticky("f1", "認知偏誤的著名研究"), sticky("f2", "乾隆皇帝")], deletes: [] });
    for (const q of ["著", "的著", "著名"]) {
      const hit = s.search(q, "owner", { limit: 10 }).elements.find((e) => e.element.id === "f1");
      expect(hit, q).toBeTruthy();
      expect(hit!.snippet.text.slice(...hit!.snippet.highlights[0]!)).toBe(q);
    }
    expect(ids(s.search("乾", "owner", { limit: 10 }))).toContain("f2");
  });

  it("finds phrases split by markdown and typed in full-width letters", () => {
    services.canvas.save("pub", { upserts: [sticky("w1", "Apple Pie")], deletes: [] });
    services.reading.createArticle({ title: "筆記", body: "認知**偏誤**是什麼" });
    const hit = s.search("認知偏誤", "owner", { limit: 10 }).articles[0]!;
    expect(hit.snippet.text).toBe("筆記 認知偏誤是什麼");
    expect(hit.snippet.text.slice(...hit.snippet.highlights[0]!)).toBe("認知偏誤");
    expect(ids(s.search("ａｐｐｌｅ", "owner", { limit: 10 }))).toContain("w1");
  });

  it("shows articles and stickies without their markdown marks", () => {
    services.canvas.save("pub", { upserts: [sticky("s2", "## 注意力 **粗體**")], deletes: [] });
    services.reading.createArticle({ title: "注意力筆記", body: "## 重點\n\n> **注意力** 是有限的\n\n1\\. 不是清單" });   // big
    const r = s.search("注意力", "owner", { limit: 10 });
    expect(r.elements.find((e) => e.element.id === "s2")!.snippet.text).toBe("注意力 粗體");
    expect(r.articles[0]!.snippet).toEqual({ text: "注意力筆記 重點 注意力 是有限的 1. 不是清單", highlights: [[0, 3], [9, 12]] });
  });

  it("shows a note's title as it was written", () => {
    services.canvas.save("pub", { upserts: [{ ...sticky("s3", "**定錨**"), data: { customData: { kind: "sticky", title: "1. __定錨__" } } }], deletes: [] });
    const hit = s.search("定錨", "owner", { limit: 10 }).elements.find((e) => e.element.id === "s3")!;
    expect(hit.snippet.text).toBe("1. __定錨__\n定錨");
  });

  it("finds colored text across the marker and shows it without markers", () => {
    services.canvas.save("pub", { upserts: [sticky("c1", "{{red|股票市場}}表現不佳")], deletes: [] });
    const hit = s.search("市場表現", "owner", { limit: 10 }).elements.find((e) => e.element.id === "c1")!;
    expect(hit.snippet.text).toBe("股票市場表現不佳");
    expect(hit.snippet.text.slice(...hit.snippet.highlights[0]!)).toBe("市場表現");
  });

  it("requires every term", () => {
    expect(s.search("認知 系統", "owner", { limit: 10 }).elements).toEqual([]);
    expect(ids(s.search("認知 高估", "owner", { limit: 10 }))).toEqual(["p1"]);
    expect(ids(s.search("偏誤會 高", "owner", { limit: 10 }))).toEqual(["p1"]);
  });

  it("returns relations and space hits", () => {
    expect(s.search("公開", "owner", { limit: 10 }).spaces.map((x) => x.name)).toEqual(["公開書"]);
    const p1 = s.search("高估", "owner", { limit: 10 }).elements[0]!;
    expect(p1.element).toMatchObject({ id: "p1", spaceName: "公開書", kind: "sticky" });
    expect(p1.relations.arrows.map((x) => x.id)).toEqual(["p2"]);
  });

  it("finds nothing for visitors", () => {
    for (const q of ["偏", "秘密卡", "快速", "書"]) {
      const { query: _, ...rest } = s.search(q, "visitor", { limit: 10 });
      expect(rest.elements).toEqual([]);
      expect(rest.spaces).toEqual([]);
    }
  });

  it("does not match mention labels even for the owner", () => {
    expect(ids(s.search("秘密卡", "owner", { limit: 10 }))).toEqual(["h1"]);
  });

  it("shows mention names in snippets", () => {
    expect(s.search("快速", "owner", { limit: 10 }).elements[0]!.snippet.text).toContain("快速直覺 秘密卡");
  });

  it("finds articles by title and body, for the owner only", () => {
    services.reading.createArticle({ title: "偏誤筆記", body: "系統一 很快 [[p1|認知卡]]" });   // big
    const owner = s.search("偏誤", "owner", { limit: 10 });
    expect(owner.articles).toEqual([{
      article: { status: "ok", id: "big", kind: "article", label: "偏誤筆記", folderPath: "" },
      snippet: { text: "偏誤筆記 系統一 很快 認知卡", highlights: [[0, 2]] },
    }]);
    expect(s.search("很快", "owner", { limit: 10 }).articles.map((a) => a.article.id)).toEqual(["big"]);
    // articles never reach the element hits, whoever asks
    expect(ids(owner)).not.toContain("big");
    expect(s.search("偏誤", "visitor", { limit: 10 }).articles).toEqual([]);
    expect(JSON.stringify(s.search("筆記", "visitor", { limit: 10 }))).not.toContain("big");
    services.reading.deleteArticle("big");
    expect(s.search("偏誤", "owner", { limit: 10 }).articles).toEqual([]);
  });

  it("highlights words found only in a link's address, in the text as it is written", () => {
    services.canvas.save("pub", { upserts: [md("u1", "看[這篇](https://example.com/cognitive-bias)")], deletes: [] });
    services.reading.createArticle({ title: "筆記", body: "看[這篇](https://example.com/cognitive-bias)" });   // big
    const r = s.search("cognitive", "owner", { limit: 10 });
    const hit = r.elements.find((e) => e.element.id === "u1")!.snippet;
    expect(hit.text.slice(...hit.highlights[0]!)).toBe("cognitive");
    const article = r.articles[0]!.snippet;
    expect(article.text.slice(...article.highlights[0]!)).toBe("cognitive");
  });

  it("reads a long article only as far as its snippet shows", () => {
    services.reading.createArticle({ title: "長文", body: "## 開頭\n偏誤就在這裡\n" + "很長的**內文**。\n".repeat(100_000) });   // big
    // the best of three runs, so a busy machine (CI runs the test files side by side) does not count: reading all of it
    // is slow every time
    let r = s.search("偏誤就在", "owner", { limit: 10 });
    let took = Infinity;
    for (let run = 0; run < 3; run++) {
      const t = performance.now();
      r = s.search("偏誤就在", "owner", { limit: 10 });
      took = Math.min(took, performance.now() - t);
    }
    expect(r.articles[0]!.snippet.text).toMatch(/^長文 開頭 偏誤就在這裡 很長的內文。.*…$/);
    expect(took).toBeLessThan(100);
  });

  it("treats FTS syntax as plain text", () => {
    for (const q of ['"', "a*", "AND", "(偏", 'x" OR "y', "NEAR(a b)", "偏誤\"會"]) {
      expect(() => s.search(q, "owner", { limit: 10 })).not.toThrow();
    }
  });

  it("builds snippets with ellipses and all highlights in the window", () => {
    const long = "前".repeat(40) + "認知" + "後".repeat(10) + "認知" + "尾".repeat(80);
    const sn = buildSnippet(long, ["认知"]);
    expect(sn.text.startsWith("…")).toBe(true);
    expect(sn.text.endsWith("…")).toBe(true);
    expect(sn.highlights.map(([a, b]) => sn.text.slice(a, b))).toEqual(["認知", "認知"]);
  });

  it("searches 10k elements within 300ms", () => {
    services.spaces.create("大書");
    const sentences = ["認知偏誤會讓我們高估自己的判斷", "系統一快速直覺，系統二緩慢理性", "定錨效應影響第一印象", "損失規避：失去的痛苦大於獲得的快樂"];
    for (let b = 0; b < 5; b++) {
      services.canvas.save("big", {
        upserts: Array.from({ length: 2000 }, (_, i) => sticky(`b${b * 2000 + i}`, `${sentences[i % 4]} 編號 ${b * 2000 + i}`)),
        deletes: [],
      });
    }
    for (const q of ["認知", "偏誤會讓", "編號 9999"]) {
      const t = performance.now();
      const r = s.search(q, "owner", { limit: 30 });
      expect(performance.now() - t).toBeLessThan(300);
      expect(r.elements.length).toBeGreaterThan(0);
    }
  });
});
