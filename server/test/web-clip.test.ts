import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { clipPage, clipSelection } from "../src/infrastructure/web/clip";
import { ImportError } from "../src/application/page-reader";

const paragraphs = Array.from({ length: 6 }, (_, i) =>
  `<p>這是第 ${i + 1} 段，內容夠長，讓 Defuddle 認得這是正文。閱讀思考工作區會把它存成 markdown，之後可以在閱讀器裡讀。</p>`).join("");
const page = (article: string, head = `<title>好文章 - 範例網站</title><meta property="og:site_name" content="範例網站">`) =>
  `<!doctype html><html><head>${head}</head><body><nav><a href="/">首頁</a> 選單 選單</nav><article>${article}</article><footer>版權所有</footer></body></html>`;

describe("clipPage", () => {
  it("keeps the article as Obsidian Web Clipper does (Defuddle), as markdown", async () => {
    const out = await clipPage(page(`<h1>好文章</h1>${paragraphs}<h2>小標</h2>
      <p>連到 <a href="/other?a=1">別篇</a>，<img src="img/pic.png" alt="圖" width="400" height="300"> 和 <strong>粗體</strong>。</p>
      <table><tr><th>欄</th><th>值</th></tr><tr><td>a</td><td>1</td></tr></table><script>alert(1)</script>`), "https://example.com/posts/1");
    expect(out.title).toBe("好文章");
    expect(out.markdown).toContain("這是第 1 段");
    expect(out.markdown).toContain("## 小標");
    expect(out.markdown).toContain("[別篇](https://example.com/other?a=1)");
    expect(out.markdown).toContain("![圖](https://example.com/posts/img/pic.png)");
    expect(out.markdown).toContain("**粗體**");
    expect(out.markdown).toMatch(/\| 欄 \| 值 \|\n\| --- \| --- \|\n\| a \| 1 \|/);
    expect(out.markdown).not.toContain("alert");
    expect(out.markdown).not.toContain("版權所有");
  });

  it("keeps a title that begins with a hashtag or has braces, which Defuddle takes for a template's leftover", async () => {
    for (const title of ["#DeClaude: a low point", "What {{x}} means"]) {
      expect((await clipPage(page(paragraphs, `<title>${title}</title>`), "https://example.com/a")).title, title).toBe(title);
      expect((await clipPage(page(paragraphs, `<meta property="og:title" content="${title}">`), "https://example.com/a")).title, title).toBe(title);
      expect((await clipPage(page(`<h1>${title}</h1>${paragraphs}`, ""), "https://example.com/a")).title, title).toBe(title);
    }
  });

  it("has no title when the page names none, or only its address: who saves it knows a better one", async () => {
    const site = `<meta property="og:site_name" content="範例網站">`;
    for (const head of [site, `<title> </title>${site}`, `<title>https://example.com/a</title>${site}`, `<meta property="og:title" content="https://example.com/a/">${site}`]) {
      expect((await clipPage(page(paragraphs, head), "https://example.com/a")).title, head).toBe("");
    }
  });

  it("leaves the credit out when the page names nobody", async () => {
    const out = await clipPage(page(paragraphs, "<title>t</title>"), "https://example.com/a");
    expect(out.markdown.startsWith("這是第 1 段")).toBe(true);
  });

  it("names the author and the site above the text when the page says them", async () => {
    const out = await clipPage(page(paragraphs,
      `<title>t</title><meta name="author" content="王小明"><meta property="og:site_name" content="範例網站">`), "https://example.com/a");
    expect(out.markdown.split("\n")[0]).toBe("*王小明 · 範例網站*");
  });

  it("never turns page text or code into a mention or a colour", async () => {
    const out = await clipPage(page(`${paragraphs}<p>寫成 [[abc|提及]] 或 {{red|紅字}}。</p>
      <pre><code>[[Main_Page|home]] {{blue|b}}</code></pre><p>行內 <code>[[xyz|y]]</code>。</p>`), "https://example.com/a");
    expect(out.markdown).not.toMatch(/\[\[(abc|Main_Page|xyz)\\?\|/);
    expect(out.markdown).not.toContain("{{");
    expect(out.markdown).toContain("提及");
    expect(out.markdown).toContain("Main_Page");
  });

  it("leaves highlighted code as written, whatever spans split its brackets", async () => {
    const out = await clipPage(page(`${paragraphs}<pre><code class="language-jsx"><span>style=</span><span>{</span><span>{</span> color: "red" }}
<span>[</span><span>[</span> -f x ]]</code></pre>`), "https://example.com/a");
    expect(out.markdown).not.toContain("\\");
    expect(out.markdown).toContain("color: \"red\"");
    expect(out.markdown).not.toMatch(/\{\{|\[\[/);
  });

  it("names the author once, from the page's structured data too", async () => {
    const ld = `<script type="application/ld+json">{"@type":"Article","author":{"@type":"Person","name":"林作者"}}</script>`;
    const out = await clipPage(page(paragraphs, `<title>t</title>${ld}`), "https://example.com/a");
    expect(out.markdown.split("\n")[0]).toBe("*林作者*");
  });

  it("drops links to places in the page itself, and keeps only web links", async () => {
    const out = await clipPage(page(`${paragraphs}<p>見 <a href="#sec">下一節</a>、<a href="javascript:alert(1)">按我</a>、<a href="/x">別篇</a>。</p>`),
      "https://example.com/a");
    expect(out.markdown).toMatch(/見 下一節 ?、 ?按我 ?、 ?\[別篇\]\(https:\/\/example\.com\/x\)/);
  });

  it("refuses a page with nothing to read", async () => {
    await expect(clipPage("<html><body></body></html>", "https://example.com/")).rejects.toThrow(ImportError);
  });
});

describe("clipSelection", () => {
  it("keeps the whole piece, however short, as markdown", async () => {
    const md = await clipSelection(`<h3>小標</h3><p>短短一句，連到 <a href="/other">別篇</a>。</p><ul><li>一</li><li>二</li></ul><script>alert(1)</script>`,
      "https://example.com/posts/1");
    expect(md).toContain("### 小標");
    expect(md).toContain("短短一句");
    expect(md).toContain("[別篇](https://example.com/other)");
    expect(md).toMatch(/- 一\n- 二/);
    expect(md).not.toContain("alert");
  });

  it("never turns the piece into a mention or a colour", async () => {
    const md = await clipSelection(`<p>[[abc|提及]] {{red|紅字}} =={yellow}底色==</p><pre><code>[[Main_Page|home]]</code></pre>`, "https://example.com/a");
    expect(md).not.toMatch(/\[\[(abc|Main_Page)\\?\|/);
    expect(md).not.toContain("{{");
    expect(md).not.toContain("=={");
  });

  it("refuses a piece with nothing to read", async () => {
    await expect(clipSelection("<p>  </p><script>x</script>", "https://example.com/")).rejects.toThrow(ImportError);
  });
});

describe("clipPage on a YouTube video", () => {
  // the transcript as the extension puts it in the page (extension/clip.js): the panel YouTube itself draws
  const segment = (at: string, text: string) =>
    `<ytd-transcript-segment-renderer><div class="segment-timestamp">${at}</div><div class="segment-text">${text}</div></ytd-transcript-segment-renderer>`;
  const video = `<!doctype html><html><head><title>好影片 - YouTube</title>
    <meta property="og:url" content="https://www.youtube.com/watch?v=abcdefghijk"><meta property="og:title" content="好影片">
    <meta property="og:description" content="影片說明"></head><body><div id="owner-name"><a href="/@channel">頻道名</a></div>
    <ytd-engagement-panel-section-list-renderer target-id="engagement-panel-searchable-transcript"><div id="segments-container">
    ${segment("0:01", "大家好，今天來談品質。")}${segment("0:05", "第二句 &lt;b&gt; 與 [[abc|提及]]。")}${segment("1:02:03", "最後一句。")}
    </div></ytd-engagement-panel-section-list-renderer></body></html>`;

  it("keeps the transcript, as Obsidian Web Clipper does", async () => {
    const out = await clipPage(video, "https://www.youtube.com/watch?v=abcdefghijk");
    expect(out.title).toBe("好影片");
    expect(out.markdown).toContain("影片說明");
    expect(out.markdown).toContain("Transcript");
    expect(out.markdown).toContain("大家好，今天來談品質。");
    expect(out.markdown).toContain("1:02:03");
    expect(out.markdown).toContain("最後一句。");
    expect(out.markdown).toContain("\\<b>");
    expect(out.markdown).not.toMatch(/\[\[abc\\?\|/);
  });
});

describe("clipPage on X (the web app without data-testid, 2026-12)", () => {
  const fixture = (name: string) => readFileSync(resolve(import.meta.dirname, "fixtures", name), "utf8");

  it("keeps an X Article as its title, its lead and its paragraphs, without X's buttons and counts", async () => {
    const out = await clipPage(fixture("x-article.html"), "https://x.com/lessig/status/2117700723345338412");
    expect(out.title).toBe("Against AI-shaming");
    const md = out.markdown;
    expect(md.split("\n")[0]).toBe("*Lessig 🇺🇦 (@lessig) · X*");
    expect(md).toContain("*Stop the scolding; look at what was made*");
    expect(md).toContain("![文章封面圖片](https://pbs.twimg.com/media/HWOVSZcXQAAqL-L?format=jpg&name=large)");
    expect(md).toMatch(/^First paragraph of the article,/m);
    expect(md).toMatch(/^Second paragraph, with \*a word in italics\* and a \[link to a paper\]\(https:\/\/example\.com\/paper\)\.$/m);
    expect(md).toContain("## A heading in the article");
    expect(md).toMatch(/^Third paragraph, under the heading, with \*\*bold words\*\* in it\.$/m);
    expect(md).toMatch(/^- A first point made in the list, a whole sentence of it\.\n- A second point made in the list, a sentence as well\.$/m);
    expect(md).toMatch(/^Last paragraph of the article\.$/m);
    // paragraphs stay paragraphs: nothing is a list item or indented under one
    expect(md).not.toMatch(/^\s*- (First|Second|Last)/m);
    expect(md).not.toMatch(/^\t/m);
    for (const chrome of ["顯示翻譯", "14 分鐘閱讀", "對話", "瀏覽", "57", "Law professor", "更多文章", "reply from someone else"]) {
      expect(md).not.toContain(chrome);
    }
  });

  it("keeps the post a page is about, not the one it answers nor the replies under it", async () => {
    const out = await clipPage(fixture("x-post.html"), "https://x.com/someone/status/2129147723576222190");
    expect(out.title).toBe("X 上的 Some One：「A post that answers another one」");
    const md = out.markdown;
    expect(md.split("\n")[0]).toBe("*Some One (@someone) · X*");
    expect(md).toMatch(/First line of the post, mentioning \[@lessig\]\(https:\/\/x\.com\/lessig\)\./);
    expect(md).toMatch(/Second line of the post\./);
    expect(md).toMatch(/\n\nA paragraph after an empty line, with a link \[example\.com\/page\]\(https:\/\/t\.co\/abc\)/);
    expect(md).toContain("![A chart of the numbers](https://pbs.twimg.com/media/ABCdefGHIjk?format=jpg&name=small)");
    for (const other of ["The post being answered", "Another reply", "顯示翻譯", "162", "瀏覽", "profile_images"]) {
      expect(md).not.toContain(other);
    }
  });

  it("finds the post on twitter.com and mobile.x.com addresses too", async () => {
    for (const host of ["twitter.com", "mobile.x.com", "www.x.com"]) {
      const out = await clipPage(fixture("x-post.html"), `https://${host}/someone/status/2129147723576222190?s=20`);
      expect(out.markdown.split("\n")[0]).toBe("*Some One (@someone) · X*");
      expect(out.markdown).not.toContain("Another reply");
    }
  });

  it("leaves a page of X it does not recognise to Defuddle, as before, and notes it (X may have changed its markup)", async () => {
    const out = await clipPage(page(paragraphs, "<title>t</title>"), "https://x.com/someone/status/1");
    expect(out.markdown).toContain("這是第 1 段");
    expect(out.note).toBe("x_unrecognized");
  });

  it("notes nothing for a post it recognises, nor for a page off X, nor for a selection", async () => {
    expect((await clipPage(fixture("x-post.html"), "https://x.com/someone/status/2129147723576222190")).note).toBeUndefined();
    expect((await clipPage(fixture("x-article.html"), "https://x.com/lessig/status/2117700723345338412")).note).toBeUndefined();
    expect((await clipPage(page(paragraphs, "<title>t</title>"), "https://example.com/someone/status/1")).note).toBeUndefined();
    expect((await clipPage(page(paragraphs, "<title>t</title>"), "https://x.com/someone")).note).toBeUndefined();
  });
});
