import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import { editorExtensions, mentionIds, renderMarkdown, renderSticky, roundTripMarkdown, type MentionView } from "../src/cards/markdown";

const SAME = [
  "# 標題\n\n內文 **粗體** 與 *斜體*。",
  "## 小節\n\n- 項目一\n- 項目二\n  - 巢狀",
  "1. 第一\n2. 第二",
  "延伸閱讀：[[card-123|另一張卡片]] 和 [[x_Y-9|標籤]]",
  "- 項目 [[b2|x]]",
  "> 引用一段話",
  "`inline code` 和\n\n```js\nconst a = 1;\n```",
  "[連結](https://example.com)",
  "第一段\n\n第二段",
  "{{red|股票市場}}表現不佳",
  "{{blue|**很重要**}}，{{green|綠}}",
  "# {{purple|標題}}\n\n- {{orange|項目}}",
  "前面\n\n![圖說](/api/files/abc123/display)\n\n後面",
  "![](https://example.com/a.png)",
  "- 清單裡的圖 ![小圖](https://example.com/b.gif)",
];

describe("markdown", () => {
  it.each(SAME)("round-trips %j unchanged", (md) => {
    expect(roundTripMarkdown(md)).toBe(md);
  });

  it("shows an article's video as a player, and keeps it through an edit", async () => {
    const html = renderMarkdown("看這段\n\n![錄影](/api/videos/v-1)\n\n![圖](/api/files/f1/display)");
    expect(html).toContain('<video src="/api/videos/v-1" controls="" preload="metadata"');
    expect(html).toContain('<img src="/api/files/f1/display" alt="圖">');
    // only the site's own videos: anything else stays an image
    expect(renderMarkdown("![x](https://evil.example/api/videos/v)")).not.toContain("<video");
    expect(renderMarkdown('![x](/api/videos/v-2 "標題")')).toContain('<video src="/api/videos/v-2"');
    expect(roundTripMarkdown("看這段\n\n![錄影](/api/videos/v-1)")).toBe("看這段\n\n![錄影](/api/videos/v-1)");
    const { Editor } = await import("@tiptap/core");
    const editor = new Editor({ extensions: editorExtensions(), content: "![錄影](/api/videos/v-1)", contentType: "markdown" });
    expect(editor.getHTML()).toContain('<video src="/api/videos/v-1"');
    editor.destroy();
  });

  it("frames an article's 互動頁 sandboxed, and keeps it through an edit", async () => {
    const html = renderMarkdown("看這個\n\n![火箭引擎](/api/pages/pg-1)");
    const frame = new DOMParser().parseFromString(html, "text/html").querySelector("iframe")!;
    expect(frame.getAttribute("src")).toBe("/api/pages/pg-1");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("title")).toBe("火箭引擎");
    expect(frame.getAttribute("loading")).toBe("lazy");
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(frame.className).toBe("article-page");
    expect(renderMarkdown('![x](/api/pages/pg-2 "標題")')).toContain('src="/api/pages/pg-2"');
    // only the site's own pages; written by hand, an iframe is another site's page, or more than scripts, it goes
    expect(renderMarkdown("![x](https://evil.example/api/pages/p)")).not.toContain("<iframe");
    expect(renderMarkdown('<iframe src="https://evil.example/"></iframe>')).not.toContain("<iframe");
    expect(renderMarkdown('<iframe src="/api/files/x/display"></iframe>')).not.toContain("<iframe");
    const handWritten = renderMarkdown('<iframe src="/api/pages/pg-3" sandbox="allow-scripts allow-same-origin" srcdoc="<b>x</b>" onload="x()"></iframe>');
    const hand = new DOMParser().parseFromString(handWritten, "text/html").querySelector("iframe")!;
    expect([hand.getAttribute("sandbox"), hand.hasAttribute("srcdoc"), hand.hasAttribute("onload")]).toEqual(["allow-scripts", false, false]);
    // nothing else of it survives: not what was inside it, not an is=""; what follows it is still sanitized
    const odd = renderMarkdown('<iframe src="/api/pages/pg-4">inside</iframe><img src="/a.png" onerror="y()"><p>後</p>');
    // (markup inside one: the whole frame goes)
    expect(renderMarkdown('<iframe src="/api/pages/pg-4"><img src=x onerror="x()"></iframe>')).not.toMatch(/iframe|onerror/);
    const oddFrame = new DOMParser().parseFromString(odd, "text/html").querySelector("iframe")!;
    expect([...oddFrame.attributes].map((a) => a.name).sort()).toEqual(["class", "loading", "referrerpolicy", "sandbox", "src", "title"]);
    expect(oddFrame.innerHTML).toBe("");
    expect(odd).not.toContain("onerror");
    expect(odd).toContain("後");
    expect(renderMarkdown('<iframe is="x-frame" src="/api/pages/pg-4"></iframe>')).not.toContain("x-frame");
    expect(roundTripMarkdown("看這個\n\n![火箭引擎](/api/pages/pg-1)")).toBe("看這個\n\n![火箭引擎](/api/pages/pg-1)");
    const { Editor } = await import("@tiptap/core");
    const editor = new Editor({ extensions: editorExtensions(), content: "![火箭引擎](/api/pages/pg-1)", contentType: "markdown" });
    expect(editor.getHTML()).toContain('<iframe src="/api/pages/pg-1"');
    expect(editor.getHTML()).toContain('sandbox="allow-scripts"');
    editor.destroy();
  });

  it("opens a picture on a line of its own as a valid article, where more pictures can still go", async () => {
    // the editor's images are inline: one alone in its paragraph must stay in that paragraph, or the article opens
    // as a document the editor rejects, and pasting or uploading another picture into it does nothing
    const { Editor } = await import("@tiptap/core");
    const editor = new Editor({ extensions: editorExtensions(), content: "第一段\n\n![](/api/files/f1/display)", contentType: "markdown" });
    expect(() => editor.state.doc.check()).not.toThrow();
    editor.commands.focus("end");
    expect(editor.chain().insertContentAt(editor.state.selection.to, { type: "image", attrs: { src: "/api/files/f2/display", alt: "" } }).run()).toBe(true);
    expect(editor.getMarkdown()).toBe("第一段\n\n![](/api/files/f1/display)![](/api/files/f2/display)");
    editor.destroy();
  });

  it("keeps an image in a list item through an edit", () => {
    // the editor writes a list item's paragraphs without the blank line between them, as it does for code: still there
    expect(roundTripMarkdown("1. 第一步\n\n   ![截圖](/api/files/f1/display)")).toContain("![截圖](/api/files/f1/display)");
  });

  it("renders mentions as links and strips scripts", () => {
    const html = renderMarkdown("看 [[c1|<b>卡片</b>]] <script>alert(1)</script><img src=x onerror=alert(1)>");
    expect(html).toContain('data-mention="c1"');
    expect(html).toContain("&lt;b&gt;卡片&lt;/b&gt;");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onerror");
  });

  it("drops a style sheet: an article never styles the page around it", () => {
    const html = renderMarkdown('前面\n\n<style>.ribbon{display:none} @import url(https://evil.example/a.css);</style>\n\n後面 <style>body{color:red}</style>');
    for (const gone of ["<style", "display:none", "evil.example", "color:red"]) expect(html).not.toContain(gone);
    expect(html).toContain("前面");
    expect(html).toContain("後面");
    // one written about, in code, is text
    expect(renderMarkdown("`<style>a{}</style>`")).toContain("&lt;style&gt;");
  });

  it("drops forms, inline styles and ids that could clobber or restyle the page", () => {
    const html = renderMarkdown(
      '<form action="https://evil.example/steal"><input name="password"><button>送出</button><select><option>a</option></select><textarea></textarea></form>'
      + '<p style="position:fixed;inset:0" id="root" name="location">文字</p><img src="https://example.com/a.png" style="width:9999px" id="x">',
    );
    for (const gone of ["<form", "<input", "<button", "<select", "<textarea", "style=", "id=", "name=", "evil.example"]) expect(html).not.toContain(gone);
    expect(html).toContain("<p>文字</p>");
    expect(html).toContain('<img src="https://example.com/a.png">');
  });

  it("keeps a task list's checkboxes, disabled, and no other input", () => {
    const html = renderMarkdown("- [x] 做完\n- [ ] 還沒\n\n<input type=\"checkbox\" onclick=\"x()\"><input type=\"text\"><input type=\"password\">");
    expect(html.match(/<input/g)?.length).toBe(3);
    expect(html).toContain('<input checked="" disabled="" type="checkbox"> 做完');
    expect(html).toContain('<input disabled="" type="checkbox"> 還沒');
    expect(html).not.toMatch(/type="text"|type="password"|onclick/);
    expect(html.match(/disabled=""/g)?.length).toBe(3);
  });

  it("renders headings and lists", () => {
    const html = renderMarkdown("# 標題\n\n- 一");
    expect(html).toContain("<h1>標題</h1>");
    expect(html).toContain("<li>一</li>");
  });

  it("renders sticky text with its line breaks, HTML as typed", () => {
    expect(renderSticky("第一行\n<i>第二行</i> [[a|A]]"))
      .toBe('<p>第一行<br>&lt;i&gt;第二行&lt;/i&gt; <a class="mention" data-mention="a">A</a></p>');
  });

  it("renders a sticky note's title first, as plain text", () => {
    expect(renderSticky("內文", undefined, "<b>複利</b> [[a|A]]"))
      .toBe('<div class="card-title">&lt;b&gt;複利&lt;/b&gt; [[a|A]]</div><p>內文</p>');
    expect(renderSticky("內文", undefined, "")).toBe("<p>內文</p>");
  });

  it("renders mentions through the view", () => {
    const view: MentionView = (id) => id === "x"
      ? { label: "已刪除的內容", className: "mention mention-deleted" } : { label: "新名", className: "mention" };
    expect(renderSticky("[[a|舊名]] [[x|舊]]", view))
      .toBe('<p><a class="mention" data-mention="a">新名</a> <a class="mention mention-deleted" data-mention="x">已刪除的內容</a></p>');
    expect(renderMarkdown("[[a|舊名]]", view)).toContain(">新名</a>");
  });

  it("keeps mentions parseable when the label contains brackets or bars", async () => {
    const { Editor } = await import("@tiptap/core");
    const editor = new Editor({ extensions: editorExtensions(), content: "", contentType: "markdown" });
    editor.commands.insertContent([
      { type: "mentionLink", attrs: { id: "c1", label: "參考 [1] 的說法" } },
      { type: "text", text: " " },
      { type: "mentionLink", attrs: { id: "c2", label: "[image]|x" } },
    ]);
    const md = editor.getMarkdown();
    editor.destroy();
    expect(md).toBe("[[c1|參考 ［1］ 的說法]] [[c2|［image］｜x]]");
    expect(mentionIds(md)).toEqual(["c1", "c2"]);
  });

  it("colors the selection and takes the color off again", async () => {
    const { Editor } = await import("@tiptap/core");
    const editor = new Editor({ extensions: editorExtensions(), content: "股票市場表現不佳", contentType: "markdown" });
    editor.chain().setTextSelection({ from: 1, to: 5 }).setTextColor("red").run();
    expect(editor.getMarkdown()).toBe("{{red|股票市場}}表現不佳");
    editor.chain().setTextSelection({ from: 3, to: 5 }).setTextColor("blue").run();
    expect(editor.getMarkdown()).toBe("{{red|股票}}{{blue|市場}}表現不佳");
    editor.chain().setTextSelection({ from: 1, to: 9 }).unsetTextColor().run();
    expect(editor.getMarkdown()).toBe("股票市場表現不佳");
    editor.destroy();
  });

  it("gives the selection a background and takes it off again (文字底色)", async () => {
    const { Editor } = await import("@tiptap/core");
    const editor = new Editor({ extensions: editorExtensions(), content: "股票市場表現不佳", contentType: "markdown" });
    editor.chain().setTextSelection({ from: 1, to: 5 }).setTextBackground("yellow").run();
    expect(editor.getMarkdown()).toBe("=={yellow}股票市場==表現不佳");
    editor.chain().setTextSelection({ from: 3, to: 5 }).setTextColor("red").run();
    expect(editor.getMarkdown()).toBe("=={yellow}股票{{red|市場}}==表現不佳");
    editor.chain().setTextSelection({ from: 1, to: 9 }).unsetTextBackground().run();
    expect(editor.getMarkdown()).toBe("股票{{red|市場}}表現不佳");
    editor.destroy();
  });

  it("keeps backgrounds and colors, one inside the other, through the editor", () => {
    for (const md of ["=={yellow}重點==在這", "=={pink}{{red|x}}==", "=={green}**粗** 與 *斜*==", "a == b", "{{red|ab=={yellow}c==}}=={yellow}de==f"]) {
      expect(roundTripMarkdown(md)).toBe(md);
    }
    expect(roundTripMarkdown("{{red|=={pink}x==}}")).toBe("=={pink}{{red|x}}==");
    expect(roundTripMarkdown("| a |\n| --- |\n| =={blue}格== |")).toContain("=={blue}格==");
  });

  it("shows backgrounds in articles and stickies, not inside code", () => {
    expect(renderMarkdown("=={yellow}**重點**==")).toContain('<span class="tb tb-yellow" data-background="yellow"><strong>重點</strong></span>');
    expect(renderMarkdown("=={pink}{{red|x}}==")).toContain('<span class="tb tb-pink" data-background="pink"><span class="tc tc-red" data-color="red">x</span></span>');
    expect(renderMarkdown("`=={yellow}x==`")).toContain("<code>=={yellow}x==</code>");
    expect(renderMarkdown("=={foo}x== a == b")).not.toContain("data-background");
    expect(renderSticky("a=={gray}<b>{{red|c}}==\n=={blue}[[m|M]]=="))
      .toBe('<p>a<span class="tb tb-gray" data-background="gray">&lt;b&gt;'
        + '<span class="tc tc-red" data-color="red">c</span></span><br>'
        + '<span class="tb tb-blue" data-background="blue"><a class="mention" data-mention="m">M</a></span></p>');
  });

  it("keeps a typed == from ending the background early", async () => {
    const { Editor } = await import("@tiptap/core");
    const editor = new Editor({ extensions: editorExtensions(), content: "=={blue}ab==", contentType: "markdown" });
    editor.chain().setTextSelection(2).insertContent("==").run();
    editor.chain().setTextSelection(5).insertContent("=").run();
    const md = editor.getMarkdown();
    editor.destroy();
    expect(md).toBe("=={blue}a＝＝b＝==");
    expect(roundTripMarkdown(md)).toBe(md);
  });

  it("lists mention ids once each", () => {
    expect(mentionIds("[[a|x]] [[b|y]] [[a|z]]")).toEqual(["a", "b"]);
  });

  it("escapes sticky mention labels exactly once", () => {
    expect(renderSticky("[[a|<x> & y]]")).toBe('<p><a class="mention" data-mention="a">&lt;x&gt; &amp; y</a></p>');
  });

  it("keeps a markdown table through the editor", () => {
    const md = "| 分類 | 案例 | 數量 |\n| --- | --- | --- |\n| 畫布 | 拖動 | 3 |\n| 搜尋 | 簡繁 | 2 |";
    const out = roundTripMarkdown(md);
    const rows = out.trim().split("\n").filter((l) => l.trim().startsWith("|"));
    expect(rows).toHaveLength(4);
    expect(rows[1]).toMatch(/^\|\s*:?-{3,}/);
    const cells = (row: string) => row.split("|").slice(1, -1).map((c) => c.trim());
    expect(cells(rows[0]!)).toEqual(["分類", "案例", "數量"]);
    expect(cells(rows[3]!)).toEqual(["搜尋", "簡繁", "2"]);
    expect(roundTripMarkdown(out)).toBe(out);
  });

  it("keeps mentions inside table cells (their | escaped, as tables require)", () => {
    const md = "| 卡片 |\n| --- |\n| 見 [[abc123\\|認知偏誤]] |";
    const out = roundTripMarkdown(md);
    expect(out).toContain("[[abc123\\|認知偏誤]]");
    expect(mentionIds(out)).toEqual(["abc123"]);
    expect(renderMarkdown(md)).toContain('data-mention="abc123"');
  });

  it("colors part of a sticky, mentions and escaping included", () => {
    expect(renderSticky("{{red|股票市場}}表現\n{{blue|<b> [[a|A]]}} {{foo|x}}"))
      .toBe('<p><span class="tc tc-red" data-color="red">股票市場</span>表現<br>'
        + '<span class="tc tc-blue" data-color="blue">&lt;b&gt; <a class="mention" data-mention="a">A</a></span> {{foo|x}}</p>');
  });

  it("colors part of a markdown card, markdown inside the span included", () => {
    const html = renderMarkdown("{{red|**股票**市場}}表現 [[a|A]] {{green|見 [[b|B]]}}");
    expect(html).toContain('<span class="tc tc-red" data-color="red"><strong>股票</strong>市場</span>表現');
    expect(html).toContain('<span class="tc tc-green" data-color="green">見 <a class="mention" data-mention="b">B</a></span>');
  });

  it("marks colored spans with their color, so copying from a card keeps it", () => {
    expect(renderSticky("{{red|x}}")).toBe('<p><span class="tc tc-red" data-color="red">x</span></p>');
    expect(renderMarkdown("{{red|x}}")).toContain('data-color="red"');
  });

  it("colors inside headings, lists and tables but not inside code", () => {
    expect(renderMarkdown("# {{red|標題}}")).toContain('<h1><span class="tc tc-red" data-color="red">標題</span></h1>');
    expect(renderMarkdown("- {{blue|項目}}")).toContain('<li><span class="tc tc-blue" data-color="blue">項目</span></li>');
    expect(renderMarkdown("| a |\n| --- |\n| {{green\\|格}} |")).toContain('<span class="tc tc-green" data-color="green">格</span>');
    expect(renderMarkdown("`{{red|x}}`")).toContain("<code>{{red|x}}</code>");
  });

  it("moves a mention out of a colored span once, then keeps the text as it is", () => {
    const once = roundTripMarkdown("{{blue|見 [[abc|第三章]]}}");
    expect(once).toBe("{{blue|見}} [[abc|第三章]]");
    expect(roundTripMarkdown(once)).toBe(once);
  });

  it("keeps colors inside table cells (their | escaped)", () => {
    const out = roundTripMarkdown("| a |\n| --- |\n| {{red\\|格}} |");
    expect(out).toContain("{{red\\|格}}");
    expect(renderMarkdown(out)).toContain('<span class="tc tc-red" data-color="red">格</span>');
  });

  it("shows tables in view mode", () => {
    expect(renderMarkdown("| a | b |\n| --- | --- |\n| 1 | 2 |")).toContain("<table>");
  });

  // CommonMark leaves ** as it is where it closes after punctuation and before a letter (`**拼字錯誤：**當變數`);
  // CJK-friendly (marked-cjk-friendly): a CJK character next to it counts as a word boundary, English stays CommonMark's
  it.each([
    ["**拼字錯誤：**當變數", "<strong>拼字錯誤：</strong>當變數"],
    ["這是**「重點」**的意思", "這是<strong>「重點」</strong>的意思"],
    ["*（註）*後面", "<em>（註）</em>後面"],
    ["**강조(괄호)**가 있다", "<strong>강조(괄호)</strong>가 있다"],
  ])("reads %j's emphasis next to CJK text, in the reader and in the editor", (md, html) => {
    expect(renderMarkdown(md)).toBe(`<p>${html}</p>\n`);
    const editor = new Editor({ extensions: editorExtensions(), content: md, contentType: "markdown" });
    expect(editor.getHTML()).toBe(`<p>${html}</p>`);
    editor.destroy();
    expect(roundTripMarkdown(md)).toBe(md);
  });

  it("leaves English emphasis as CommonMark has it", () => {
    expect(renderMarkdown("**foo:**bar")).toBe("<p>**foo:**bar</p>\n");
    expect(renderMarkdown("**foo:** bar")).toBe("<p><strong>foo:</strong> bar</p>\n");
  });
});
