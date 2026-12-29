import { describe, expect, it } from "vitest";
import { renderSticky } from "../src/cards/markdown";

const draw = (text: string) => {
  const box = document.createElement("div");
  box.innerHTML = renderSticky(text);
  return box;
};
const all = (text: string, selector: string) => [...draw(text).querySelectorAll(selector)].map((e) => e.textContent);

describe("markdown in a sticky note", () => {
  it("draws headings, lists, quotes, rules, tables and inline marks", () => {
    expect(all("# 大\n## 中\n內文", "h1, h2, p")).toEqual(["大", "中", "內文"]);
    expect(all("- 甲\n- 乙\n  - 丙", "li li, ul > li:first-child")).toEqual(["甲", "丙"]);
    expect(all("1. 甲\n2. 乙", "ol > li")).toEqual(["甲", "乙"]);
    expect(all("> 引用", "blockquote")).toEqual(["\n引用\n"]);
    expect(all("**粗**與*斜*、~~刪~~、`碼`", "strong, em, del, code")).toEqual(["粗", "斜", "刪", "碼"]);
    expect(all("**重點：**這樣也是粗體", "strong")).toEqual(["重點："]);
    expect(all("| 甲 | 乙 |\n| --- | --- |\n| [[a|A]] | {{red|紅}} |", "td")).toEqual(["A", "紅"]);
    const tasks = draw("- [x] 做完\n- [ ] 還沒").querySelectorAll("input");
    expect([...tasks].map((i) => [i.disabled, i.checked])).toEqual([[true, true], [true, false]]);
  });

  it("keeps mentions as links wherever they are, whatever their names have in them", () => {
    for (const text of ["- 見 [[a|甲]]", "# [[a|甲]]", "**重點 [[a|甲]]**", "> [[a|甲]]", "{{red|[[a|甲]]}}", "[[a|甲]](https://example.com)"]) {
      expect(all(text, "a.mention[data-mention=a]"), text).toEqual(["甲"]);
    }
    expect(all("**重點 [[a_b|5*3 **_x_]] 完**", "strong > a.mention")).toEqual(["5*3 **_x_"]);
    expect(draw("[[a|<b>x</b>]]").querySelector("b")).toBeNull();
    expect(renderSticky("[[a|舊]]", () => ({ label: "新", className: "mention" }))).toContain(">新</a>");
    expect(renderSticky("[[a|舊]]")).toContain(">舊</a>");
  });

  it("keeps what plain text had: line breaks, HTML as typed, ranges, indents, lines under a text", () => {
    expect(draw("一\n二").innerHTML).toBe("<p>一<br>二</p>");
    expect(all("<b>x</b> <img src=x onerror=1>\n<div>y</div>", "b, img, div")).toEqual([]);
    expect(draw("<b>x</b>").textContent).toBe("<b>x</b>");
    expect(all("5~10，3~4", "del")).toEqual([]);
    expect(all("    縮排", "code")).toEqual([]);
    expect(draw("    縮排").textContent!.trim()).toBe("縮排");
    expect(all("一段字\n---\n下一段", "h1, h2, p")).toEqual(["一段字", "下一段"]);
    expect(draw("[重點]: 內容").textContent).toBe("[重點]: 內容");
    expect(draw("花了 $5 和 $6").textContent).toBe("花了 $5 和 $6");
    expect(renderSticky("")).toBe("");
  });

  it("draws a plain note without the parser just as the parser does", () => {
    for (const text of ["一", "一\n二 <b>三</b> \"四\" it's", "2024 年\n3.5 倍\na-b"]) {
      // (an escaped * in a paragraph after it sends the same words through the parser)
      const parsed = draw(`${text}\n\n\\*`);
      parsed.lastElementChild!.remove();
      expect(draw(text).innerHTML.trim(), text).toBe(parsed.innerHTML.trim());
    }
  });

  it("reads the mark of a line colored whole", () => {
    expect(all("{{red|- 甲}}\n=={yellow}- {{blue|乙}}==", "li > span")).toEqual(["甲", "乙"]);
    expect(all("{{red|# 標題}}", "h1 > .tc-red")).toEqual(["標題"]);
  });

  it("never loses the words of a note written as plain text", () => {
    for (const text of ["~~~加油~~~\n內文", "~~~ 分隔 ~~~\n第一", "```重點\n內文", "2024. 年開始", "#", ">", "```", "[見](附註)"]) {
      expect(draw(text).textContent!.replace(/\s+/g, ""), text).toBe(text.replace(/\s+/g, ""));
    }
    expect(all("```\na*b*\n```", "pre code")).toEqual(["a*b*\n"]);
    expect([...draw("1. 甲\n3. 乙\n7. 丙").querySelectorAll("li")].map((li) => li.value)).toEqual([1, 3, 7]);
  });

  it("keeps mentions and colors in any table, after an address, and in what is no link", () => {
    expect(all("甲 | 乙\n--- | ---\n[[a|A]] | {{red|丙}}", "td")).toEqual(["A", "丙"]);
    expect(all("> | 甲 | 乙 |\n> | --- | --- |\n> | [[a|A]] | y |", "td > a.mention")).toEqual(["A"]);
    expect(draw("| [[a|A]] |").textContent).toBe("| A |");
    expect(all("https://x.com/[[a|甲]]", "a")).toEqual(["https://x.com/", "甲"]);
    expect(all("https://x.com/a=={yellow}重點==", ".tb-yellow")).toEqual(["重點"]);
    expect(all("[見 [[a|甲]]](附註)", "a.mention")).toEqual(["甲"]);
    expect(all("{{red|1. }}重點", ".tc-red")).toEqual(["1. "]);
    expect(all("**重點 {{red|甲**}}", ".tc-red")).toEqual(["甲**"]);
  });

  it("draws text far too deep as it is written, at once", () => {
    for (const text of ["1. ".repeat(6000), ">".repeat(20000), "*a ".repeat(6600)]) {
      const at = performance.now();
      expect(draw(text).textContent).toBe(text);
      expect(performance.now() - at).toBeLessThan(1000);
    }
  });

  it("links to a picture instead of loading it", () => {
    const box = draw("![圖](https://example.com/a.png)");
    expect(box.querySelector("img")).toBeNull();
    expect(box.querySelector("a.card-link")!.getAttribute("href")).toBe("https://example.com/a.png");
  });
});
