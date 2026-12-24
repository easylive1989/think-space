import { describe, it, expect } from "vitest";
import { markdownAsText, markdownHeadings } from "../src";

// inputs as the markdown card editor (TipTap), the article import (turndown) and the think CLI write them
describe("markdownAsText", () => {
  it("takes the markers off headings, quotes and lists", () => {
    expect(markdownAsText("## 1% 的進步 #tag")).toBe("1% 的進步 #tag");
    expect(markdownAsText("### 標題 ###")).toBe("標題");
    expect(markdownAsText("> 引用的話\n> > 巢狀\n> - 引用裡的清單")).toBe("引用的話\n巢狀\n引用裡的清單");
    expect(markdownAsText("- 清單\n- 二\n\n1. 第一\n  - 內層\n* 星號\n+ 加號\n2) 括號")).toBe("清單\n二\n\n第一\n內層\n星號\n加號\n括號");
    expect(markdownAsText("- [ ] 待辦\n- [x] 完成")).toBe("待辦\n完成");
  });

  it("drops rules, code fences and table separators, and keeps the cells of a row", () => {
    expect(markdownAsText("上\n\n---\n\n***\n- - -\n下")).toBe("上\n\n\n\n\n\n下");
    expect(markdownAsText("```js\nconst x = **1**;\n```")).toBe("\nconst x = **1**;\n");
    expect(markdownAsText("| 書名   | 作者     |\n| ---- | ------ |\n| 快思慢想 | a \\| b |")).toBe("書名 作者\n\n快思慢想 a | b");
    expect(markdownAsText("| 左 | 右 | 中 |\n| :--- | ---: | :-: |")).toBe("左 右 中\n");
  });

  // as the cards' renderer reads it (marked-cjk-friendly): a CJK character next to a run counts as a word boundary
  it("takes the marks off emphasis next to CJK text", () => {
    expect(markdownAsText("**拼字錯誤：**當變數")).toBe("拼字錯誤：當變數");
    expect(markdownAsText("這是**「重點」**的意思，*（註）*後面")).toBe("這是「重點」的意思，（註）後面");
    expect(markdownAsText("**강조(괄호)**가 있다")).toBe("강조(괄호)가 있다");
    // English stays CommonMark's
    expect(markdownAsText("**foo:**bar")).toBe("**foo:**bar");
  });

  it("takes the marks off emphasis, code and links", () => {
    expect(markdownAsText("**粗體** 和 *斜體*、`a*b*c`、[連結](https://example.com)、~~刪除~~"))
      .toBe("粗體 和 斜體、a*b*c、連結、刪除");
    expect(markdownAsText("***粗斜*** [**粗連結**](https://a.b/c_d) __底__ _斜_")).toBe("粗斜 粗連結 底 斜");
    expect(markdownAsText("### **粗體標題** 與 `code`")).toBe("粗體標題 與 code");
    expect(markdownAsText("``a`b`` ![封面](https://x/y.png) ![](https://x/z.png)")).toBe("a`b 封面 ");
    expect(markdownAsText('[文字](https://x "標題") [維基](https://en.wikipedia.org/wiki/A_(b)) <https://example.com>'))
      .toBe("文字 維基 https://example.com");
  });

  it("leaves what only looks like markdown", () => {
    expect(markdownAsText("snake_case_name、2 * 3 * 4、價格 $5、a_b_c")).toBe("snake_case_name、2 * 3 * 4、價格 $5、a_b_c");
    expect(markdownAsText("看 [[abc|名字]] 與 {{red|紅字}}")).toBe("看 [[abc|名字]] 與 {{red|紅字}}");
    expect(markdownAsText("第一行重點\n第二行")).toBe("第一行重點\n第二行");
  });

  it("reads escapes and entities as the characters they stand for", () => {
    expect(markdownAsText("\\* 不是清單、\\_底線\\_、\\\\ 反斜線、2 \\* 3、\\[x\\]")).toBe("* 不是清單、_底線_、\\ 反斜線、2 * 3、[x]");
    expect(markdownAsText("&gt; 不是引用")).toBe("> 不是引用");
    expect(markdownAsText("a &amp; b &lt; c &gt; d &quot;q&quot; &#39;x&#39; &#x41;&nbsp;z")).toBe("a & b < c > d \"q\" 'x' A\u00a0z");
    // what was typed as "&lt;" stays that way
    expect(markdownAsText("&amp;lt;")).toBe("&lt;");
    // written by an article import (turndown)
    expect(markdownAsText("1\\. 不是數字 \\# 不是標題 \\- 不是清單")).toBe("1. 不是數字 # 不是標題 - 不是清單");
  });

  it("drops the backslash of a hard line break", () => {
    expect(markdownAsText("第一行\\\n第二行")).toBe("第一行\n第二行");
  });

  it("pairs nested emphasis the way the card shows it (CommonMark's rule of 3)", () => {
    // TipTap writes bold around italic like this; Chinese has no spaces, so every run can both open and close
    expect(markdownAsText("前**粗*斜*粗**後")).toBe("前粗斜粗後");
    expect(markdownAsText("**粗*斜粗***")).toBe("粗斜粗");
    expect(markdownAsText("*斜**粗***後")).toBe("斜粗後");
    expect(markdownAsText("**a*b*c**")).toBe("abc");
    expect(markdownAsText("*foo**bar*")).toBe("foo**bar");
    expect(markdownAsText("**foo*bar**")).toBe("foo*bar");
    // what lies between a pair is text, marks and all
    expect(markdownAsText("*a _b* c_")).toBe("a _b c_");
  });

  it("strikes through with one tilde too, as the article import writes it", () => {
    expect(markdownAsText("價格 ~100~ 80 元，~舊的說法~。")).toBe("價格 100 80 元，舊的說法。");
    expect(markdownAsText("約 ~100 元，a ~~~b~~~ c")).toBe("約 ~100 元，a ~~~b~~~ c");
  });

  it("reads a linked image as its words, and code inside a link or emphasis", () => {
    expect(markdownAsText("[![Build Status](https://img.shields.io/x.svg)](https://github.com/x/y/actions) [![](https://e.com/t.jpg)](https://e.com/f.jpg)"))
      .toBe("Build Status ");
    expect(markdownAsText("用 [`Array.prototype.map()`](https://developer.mozilla.org/x) 轉換陣列。")).toBe("用 Array.prototype.map() 轉換陣列。");
    expect(markdownAsText("**`npm ci`** 會依照 lock 檔")).toBe("npm ci 會依照 lock 檔");
    // a code span keeps its marks, and loses one space on each side when it has both
    expect(markdownAsText("`` `a` `` 與 `**b**`")).toBe("`a` 與 **b**");
  });

  it("knows code blocks inside quotes and list items", () => {
    expect(markdownAsText("> 引用\n>\n> ```\n> quoted **code**\n> ```\n之後 **粗**")).toBe("引用\n\n\nquoted **code**\n\n之後 粗");
    expect(markdownAsText("- 項目\n  ```\n  listed *code*\n  ```")).toBe("項目\n\nlisted *code*\n");
  });

  it("only reads rows as a table when a separator row follows the first, and === only under a paragraph", () => {
    expect(markdownAsText("| 不是表格 |\n內文")).toBe("| 不是表格 |\n內文");
    expect(markdownAsText("===\n標題\n===")).toBe("===\n標題\n");
    expect(markdownAsText("標題\r\n---\r\n### x ###\r\n")).toBe("標題\n\nx\n");
  });

  it("decodes the entities people write and never makes broken characters", () => {
    expect(markdownAsText("&copy; &mdash; &hellip; &rarr; &times;")).toBe("© — … → ×");
    expect(markdownAsText("&#0; &#55296; &#x110000;")).toBe("\ufffd \ufffd \ufffd");
  });

  it("leaves private-use characters (icon fonts pasted from the web) alone", () => {
    expect(markdownAsText("\ue041 \\* \uf0e0 `a`")).toContain("\ue041");
    expect(markdownAsText("\ue041 \\* \uf0e0 `a`")).toContain("\uf0e0");
  });

  it("takes linear time, whatever the line", () => {
    const lines = [
      "[".repeat(50_000) + "]( ", "![".repeat(50_000) + "]( ", `# a${" ".repeat(100_000)}#x`, "[a](x".repeat(20_000),
      Array.from({ length: 400 }, (_, i) => "`".repeat(i + 1) + "x").join(""), "*x ".repeat(30_000), "_x_".repeat(30_000),
      "<http".repeat(20_000), "[a](<x".repeat(20_000), '[a](x "t'.repeat(15_000), "**a*".repeat(25_000),
      "&amp".repeat(30_000), "<em ".repeat(30_000), "[a](x[a](".repeat(15_000), `${String.fromCharCode(0xe041)}\\*`.repeat(30_000),
      Array.from({ length: 20_000 }, (_, i) => `&#${0xe000 + (i % 6400)};`).join(""), "<a@b".repeat(50_000),
      "<a@" + "a.".repeat(100_000), "<a@" + "a-".repeat(100_000),
      // block structure: deep quotes and lists, lines that go on in them, a paragraph's lazy lines
      ("> ".repeat(1000) + "a\n").repeat(200), ("- ".repeat(1000) + "a\n").repeat(200),
      "- ".repeat(50_000) + "a\n" + "    x\n".repeat(50_000), "> a\n" + "b\n".repeat(100_000),
      "- ```\n" + "  code\n".repeat(100_000), "-".repeat(1_000_000), "\t".repeat(1_000_000) + "x",
    ];
    // the best of two runs, so a busy machine (CI runs the test files side by side) does not count; anything worse
    // than linear on lines this long takes many seconds, far past the bound
    const time = (line: string) => {
      let best = Infinity;
      for (let run = 0; run < 2; run++) {
        const start = performance.now();
        markdownAsText(line);
        best = Math.min(best, performance.now() - start);
      }
      return best;
    };
    for (const line of lines) expect(time(line), line.slice(0, 12)).toBeLessThan(1000);
  });

  it("never takes a decoded entity for one of its own placeholders (icon fonts write &#xf007;)", () => {
    const pua = (n: number) => String.fromCharCode(n);
    expect(markdownAsText("x &#xE100; y")).toBe(`x ${pua(0xe100)} y`);
    expect(markdownAsText("x &#xE02A; y")).toBe(`x ${pua(0xe02a)} y`);
    expect(markdownAsText("`a` &#xE100; y")).toBe(`a ${pua(0xe100)} y`);
    expect(markdownAsText("[&#xE100;](https://e.com)")).toBe(pua(0xe100));
    expect(markdownAsText("## 使用者圖示 &#xf007; 的用法")).toBe(`使用者圖示 ${pua(0xf007)} 的用法`);
    expect(markdownAsText("| &#xf007; |\n| --- |")).toBe(`${pua(0xf007)}\n`);
  });

  it("reads a line with private-use characters of its own like any other", () => {
    const icon = String.fromCharCode(0xe041);
    expect(markdownAsText(`${icon} Apple \\*不是強調\\* 與 \`a*b*c\` [連結](https://e.com)`)).toBe(`${icon} Apple *不是強調* 與 a*b*c 連結`);
  });

  it("counts ~ as punctuation next to emphasis, as strikethrough around emphasis needs", () => {
    expect(markdownAsText("~~前*重點。*~~")).toBe("前重點。");
    expect(markdownAsText("~~刪除~~**「粗體」**")).toBe("刪除「粗體」");
    expect(markdownAsText("~~刪除~~*（註）*")).toBe("刪除（註）");
  });

  it("reads strikethrough inside bold or italics as the card shows it (TipTap writes **~~刪除~~**)", () => {
    expect(markdownAsText("前文**~~刪除~~**後文，前文*~~刪除~~*後文")).toBe("前文刪除後文，前文刪除後文");
    expect(markdownAsText("**~~刪除~~**後文 word**~~strike~~**word")).toBe("刪除後文 wordstrikeword");
    expect(markdownAsText("前文*斜~~刪除~~*後文、中文*~~；~~*")).toBe("前文斜刪除後文、中文；");
    // a strikethrough that cannot close stays, marks and all, as the card shows it; before a CJK character it can
    expect(markdownAsText("pre~~del**bold**~~post")).toBe("pre~~delbold~~post");
    expect(markdownAsText("前文~~刪除**粗**~~後文")).toBe("前文刪除粗後文");
  });

  it("keeps a single ~ between digits (a range: the article import leaves them unescaped), and strikes through with it elsewhere", () => {
    expect(markdownAsText("每天運動 3~5 次，每次 10~20 分鐘，約 1~2 週見效。")).toBe("每天運動 3~5 次，每次 10~20 分鐘，約 1~2 週見效。");
    expect(markdownAsText("價格~100~元，x~中文~y")).toBe("價格100元，x中文y");
  });

  it("reads links whose address or title has brackets", () => {
    expect(markdownAsText("[連結](https://e.com/?q[]=1) 後面")).toBe("連結 後面");
    expect(markdownAsText("[https://e.com/?q\\[\\]=1](https://e.com/?q[]=1)")).toBe("https://e.com/?q[]=1");
    expect(markdownAsText("[本機](http://[::1]:8080/a) 與 ![圖](https://e.com/i[1].png)")).toBe("本機 與 圖");
    expect(markdownAsText('[x](https://e.com "標題 [1]") [y](<https://e.com/a b[1]>)')).toBe("x y");
  });

  it("reads tables without outer bars, inline HTML tags, and a heading's last backslash", () => {
    expect(markdownAsText("a | b\n--- | ---\n1 | 2")).toBe("a b\n\n1 2");
    // TipTap writes these when italics run past the end of a link; a typed < is written &lt;
    expect(markdownAsText("[w*x*](https://e.com)<em>y</em> 與 &lt;em&gt;")).toBe("wxy 與 <em>");
    expect(markdownAsText("## 標題 \\")).toBe("標題 \\");
  });

  it("decodes entities once, and reads the rest as it is when a line has more atoms than it can hold", () => {
    expect(markdownAsText("`a` ".repeat(6000) + "[&amp;lt;](x)")).toBe("a ".repeat(6000) + "&lt;");
    const crowded = Array.from({ length: 7000 }, (_, i) => `\`${i}\``).join(" ") + " [&amp;lt;](x) **粗**";
    const text = markdownAsText(crowded);
    expect(text.startsWith("0 1 2 ")).toBe(true);
    expect(text).not.toContain("<");
    expect(text.endsWith(" 粗")).toBe(true);
  });

  it("lists the headings a card or an article has, as marked makes them", () => {
    const md = "# \n## C# ##\n標題\n===\n> ### 引用\n- #### 清單\n- 項目\n---\n```\n# 碼\n```\n段落\n---";
    expect(Array.from(markdownHeadings(md))).toEqual([
      { level: 1, text: "" }, { level: 2, text: "C#" }, { level: 1, text: "標題" }, { level: 3, text: "引用" },
      { level: 4, text: "清單" }, { level: 2, text: "段落" },
    ]);
  });

  it("keeps a backslash that ends a paragraph or a heading, as only a line break inside one drops it", () => {
    expect(markdownAsText("第一行\\\n- 清單")).toBe("第一行\\\n清單");
    expect(markdownAsText("最後一行\\")).toBe("最後一行\\");
    expect(markdownAsText("一\\\n二\\\n\n三")).toBe("一\n二\\\n\n三");
  });

  it("only reads a table when the separator row has as many cells, and ends it at a line without bars", () => {
    expect(markdownAsText("a | b\n--- | --- | ---")).toBe("a | b\n--- | --- | ---");
    expect(markdownAsText("a | b\n---")).toBe("a | b\n");
    expect(markdownAsText("| a | b |\n|---|---|\n| 1 | 2 |\n之後 **粗**")).toBe("a b\n\n1 2\n之後 粗");
    expect(markdownAsText("- a | b\n- --- | ---")).toBe("a | b\n--- | ---");
  });

  it("reads list items and quotes by how far their lines are indented, as the article import writes them", () => {
    const headings = (md: string) => Array.from(markdownHeadings(md));
    expect(headings("-   intro\n    \n    ### Sub\n\n## After")).toEqual([{ level: 3, text: "Sub" }, { level: 2, text: "After" }]);
    expect(headings("- a\n  - b\n    #### deep\n10. ten\n    ### sub\n-   a\n    > ### Q")).toEqual([
      { level: 4, text: "deep" }, { level: 3, text: "sub" }, { level: 3, text: "Q" },
    ]);
    expect(markdownAsText("1. ```bash\n   npm ci\n   ```\n## 下一節\n## 再下一節")).toBe("\nnpm ci\n\n下一節\n再下一節");
    expect(headings("1. ```bash\n   # 註解\n   ```\n## 下一節")).toEqual([{ level: 2, text: "下一節" }]);
    // a paragraph goes on through lines that only look like a list item or a heading
    expect(headings("para\n    - # a")).toEqual([]);
    expect(markdownAsText("para\n    - # a")).toBe("para\n- # a");
    expect(headings("- a\n\n      # 程式碼\n-  a\n\n   # 標題")).toEqual([{ level: 1, text: "標題" }]);
  });

  it("underlines a heading as marked does, past the end of a quote or a list item too", () => {
    const headings = (md: string) => Array.from(markdownHeadings(md));
    expect(headings("> a\n===\n\n> b\n> ===\n\n> c\n> ---")).toEqual([{ level: 1, text: "b" }, { level: 2, text: "c" }]);
    expect(markdownAsText("> a\n===")).toBe("a\n===");
    expect(headings("- a\nb\n===\n\n- c\n---")).toEqual([{ level: 1, text: "a\nb" }]);
    expect(headings("第一行\n第二行\n---")).toEqual([{ level: 2, text: "第一行\n第二行" }]);
  });

  it("reads a rule of any length", () => {
    expect(() => markdownAsText("# 標題\n\n" + "-".repeat(2_200_000))).not.toThrow();
    expect(markdownAsText("段落\n\n" + "- ".repeat(100_000))).toBe("段落\n\n");
  });

  it("reads e-mail autolinks and only takes known tags for HTML", () => {
    expect(markdownAsText("寫信到 <a@b.com> 或 <foo.bar@example.com>")).toBe("寫信到 a@b.com 或 foo.bar@example.com");
    expect(markdownAsText("<a href=\"https://e.com\">連結</a> 與 <br/> 換行")).toBe("連結 與  換行");
  });
});

describe("colored quotes as text", () => {
  it("drop the quote's color marker", () => {
    expect(markdownAsText("> [!NOTE]\n> 重要的事")).toBe("\n重要的事");
    expect(markdownAsText("> [!tip]\n>\n> > [!CAUTION]\n> > 小心")).toBe("\n\n\n小心");
  });

  it("keep a marker that is part of the words", () => {
    expect(markdownAsText("> 前面\n> [!NOTE]")).toBe("前面\n[!NOTE]");
    expect(markdownAsText("[!NOTE]")).toBe("[!NOTE]");
  });
});
