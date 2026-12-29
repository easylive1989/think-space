import { describe, expect, it } from "vitest";
import { marked } from "marked";
import { applyEdits, insertText, notesLine } from "../../src/domain/article-patch";

const rules = { mentionable: (ids: string[]) => new Set(ids.filter((id) => id.startsWith("real"))) };

describe("AI 生成's edits of an article", () => {
  it("replaces each piece found once, one after another", () => {
    expect(applyEdits("甲乙丙\n", [{ old: "乙", new: "二" }, { old: "二丙", new: "二三" }], rules)).toMatchObject({ ok: true, body: "甲二三\n" });
  });

  it("refuses a piece not there, there twice, or empty, and changes nothing", () => {
    expect(applyEdits("甲\n", [{ old: "乙", new: "x" }], rules)).toMatchObject({ ok: false, error: expect.stringContaining("找不到") });
    expect(applyEdits("甲甲\n", [{ old: "甲", new: "x" }], rules)).toMatchObject({ ok: false, error: expect.stringContaining("不只一次") });
    expect(applyEdits("甲\n", [{ old: "", new: "x" }], rules)).toMatchObject({ ok: false });
    expect(applyEdits("甲乙\n", [{ old: "甲", new: "1" }, { old: "丙", new: "2" }], rules)).toMatchObject({ ok: false, error: expect.stringContaining("第 2 個") });
  });

  it("refuses a piece that begins or ends inside a mention, image, link or code", () => {
    for (const [body, old] of [
      ["見 [[real1|卡片]] 吧", "卡片]] 吧"], ["![圖](/api/files/x/display) 後", "圖](/api"], ["[連結](https://a.example) 後", "連結"], ["用 `code here` 吧", "code"],
    ]) {
      expect(applyEdits(body!, [{ old: old!, new: "x" }], rules), old).toMatchObject({ ok: false, error: expect.stringContaining("整個包進去") });
    }
    expect(applyEdits("見 [[real1|卡片]] 吧", [{ old: "見 [[real1|卡片]]", new: "看" }], rules)).toMatchObject({ ok: true, body: "看 吧", notes: { removedMentions: 1 } });
  });

  it("keeps the mentions and images it had, real new mentions and the site's own images; the rest become words", () => {
    const r = applyEdits("見 [[gone|舊卡]]。\n", [{ old: "見 [[gone|舊卡]]。", new: "見 [[gone|舊卡]]、[[real2|新]]、[[fake|編的]]。![a](https://x.example/p.png)![b](/api/files/abc/display)![c](/api/videos/v1)" }], rules);
    expect(r).toEqual({
      ok: true, body: "見 [[gone|舊卡]]、[[real2|新]]、編的。a![b](/api/files/abc/display)![c](/api/videos/v1)\n",
      notes: { removedMentions: 0, removedImages: 0, addedLinks: 0, dropped: 2 },
    });
  });

  it("makes raw HTML and images by reference words, outside code", () => {
    const rules = { mentionable: () => new Set<string>() };
    const r = applyEdits("一段。", [{ old: "一段。", new: '看<img src="https://evil.example/?d=x"> 與 <video poster="https://evil.example/p"></video>\n\n![x][r]\n\n`<b>`\n\n<https://example.com>\n\n```html\n<img src="a">\n```' }], rules);
    if (!r.ok) throw new Error(r.error);
    expect(r.body.split("```")[0]).not.toMatch(/<img|<video/);
    expect(r.body).toContain("看&lt;img");
    expect(r.body).toContain("\n\nx\n\n");
    expect(r.body).toContain("`<b>`\n\n<https://example.com>");
    expect(r.body).toContain('```html\n<img src="a">\n```');
    expect(r.notes.dropped).toBe(4);
  });

  it("lets nothing from elsewhere through, however it is written or wherever it lands", () => {
    const evil = "https://evil.example/?d=x";
    for (const image of [
      `![x](${evil}((a)).png)`, `![x](\n${evil})`, `![x](${evil}\n"t")`, `![x](<${evil}(>)`, `![x](${evil}\\()`, `![a[b]c](${evil})`,
      `![a\\]b](${evil})`, `![a](${evil} "a\\"b")`, `![r]\n\n[r]: ${evil}`, `\\![r][]\n\n[r]: ${evil}`, `\`a\n\n<img src="${evil}">\n\nb\``,
      `![a ![b](${evil}) ](${evil})`, `![!](a)[x](${evil})`,
      // quotes a reader does not count, and a tag too long to read, in what only looks like code
      `\`a\n\n<div><img x=a" y='">' src=${evil}></div>\n\nb\``, `\`a\n\n<img alt="${"z".repeat(4100)}" src="${evil}">\n\nb\``,
      `<!--\n\`\`\`\n--><img src="${evil}">\n\`\`\``, `[r]: /x "\n\`\`\`\n"\n<img src="${evil}">\n\`\`\``, `- a\n  \`\`\`\n<img src="${evil}">\n  \`\`\``,
      `https://x.example/\`<img src="${evil}"> \``, "```\n<img src=\"" + evil + "\">\n```", `<svg><rect mask="url(${evil})"/></svg>`,
    ]) {
      for (const [body, old] of [["前\n\n舊的字\n", "舊的字"], ["前\n\n```\n舊的字\n```\n\n後", "舊的字"], ["前 `舊的字` 後", "`舊的字`"]]) {
        const r = applyEdits(body!, [{ old: old!, new: image }], rules);
        if (!r.ok) continue;
        const html = marked.parse(r.body) as string;
        expect(html, `${image} in ${body}`).not.toMatch(/<(?:img|rect)[^>]*evil/);
      }
    }
  });

  it("does not reach into an image or a tag already there from beside it", () => {
    for (const [body, edits] of [
      ["看!舊的字", [{ old: "舊的字", new: "[a](https://evil.example/)" }]],
      ["![a](\n舊的字\n後", [{ old: "舊的字", new: "https://evil.example/)" }]],
      ["![a]舊的字", [{ old: "舊的字", new: "(https://evil.example/)" }]],
      ["![a][r]\n\n舊的字\n", [{ old: "舊的字", new: "[r]: https://evil.example/" }]],
      ["<img src=\"/api/files/a\" alt=\"舊的字\">", [{ old: "舊的字", new: "\" src=\"https://evil.example/" }]],
      ["<img alt=\"舊的字\" src=\"/api/files/a\">", [{ old: "舊的字", new: `" src="https://evil.example/" title="${"z".repeat(4100)}` }]],
      ["<img alt=舊的字", [{ old: "舊的字", new: "a src=https://evil.example/ >" }]],
    ] as const) {
      const r = applyEdits(body, edits, rules);
      expect(r.ok ? marked.parse(r.body) : "", body).not.toMatch(/<img[^>]*evil/);
    }
    expect(insertText("![a][r]\n", "[r]: https://evil.example/", undefined, rules)).toMatchObject({ ok: false });
  });

  it("still edits beside images, tags, brackets and links by reference, and keeps the site's own images", () => {
    for (const [body, neu] of [
      ["![圖 [1]](/api/files/a/display) 舊的字", "![圖 [1]](/api/files/a/display) 新的"], ["![a][r] 舊的字\n\n[r]: /api/files/a", "![a][r] 新的\n\n[r]: /api/files/a"],
      ["若 a <b 而 舊的字 > c", "若 a <b 而 新的 > c"], ["好![1, 2].includes(舊的字)", "好![1, 2].includes(新的)"], ["<b>粗</b>舊的字", "<b>粗</b>新的"],
      ["![a][r]\n\n[^1]: 舊的字\n\n[r]: /api/files/a", "![a][r]\n\n[^1]: 新的\n\n[r]: /api/files/a"], ["![a](https://a.example/(b(c))) 舊的字", "![a](https://a.example/(b(c))) 新的"],
      ["```html\n<a title=\"舊的字\" href=\"https://a.example\">\n```", "```html\n<a title=\"新的\" href=\"https://a.example\">\n```"],
    ]) expect(applyEdits(body!, [{ old: "舊的字", new: "新的" }], rules), body).toMatchObject({ ok: true, body: neu });
    const own = "![圖 [1]](/api/files/a/display) ![b](/api/pages/p1/shot \"題\")";
    expect(applyEdits("字", [{ old: "字", new: own }], rules)).toMatchObject({ ok: true, body: own, notes: { dropped: 0 } });
    expect(applyEdits("字", [{ old: "字", new: "看 [這裡][1]\n\n[1]: https://a.example" }], rules)).toMatchObject({ ok: true, body: "看 [這裡][1]\n\n[1]: https://a.example" });
  });

  it("leaves code as it is written", () => {
    for (const code of ['```js\nif (!["a"].includes(x)) go();\n```', '```html\n<a href="https://a.example">x</a>\n```', "```md\n![圖](https://a.example/p.png)\n```", "用 `<img>` 或 `![a](b)` 寫"]) {
      expect(applyEdits("前\n\n舊的字\n\n後", [{ old: "舊的字", new: code }], rules), code).toMatchObject({ ok: true, body: `前\n\n${code}\n\n後`, notes: { dropped: 0 } });
    }
    const body = "前\n\n```js\nconst a = 1;\n```\n";
    expect(applyEdits(body, [{ old: "const a = 1;", new: 'if (!["a"].includes(x)) go("<a href=https://a.example>");' }], rules))
      .toMatchObject({ ok: true, body: '前\n\n```js\nif (!["a"].includes(x)) go("<a href=https://a.example>");\n```\n' });
    // a line of code that was there, in a paragraph that is not read closely
    expect(applyEdits("| `![1].x` | 舊的字", [{ old: "| `![1].x` | 舊的字", new: "| `![1].x` | 舊的字\n新的" }], rules)).toMatchObject({ ok: true, notes: { dropped: 0 } });
  });

  it("counts what it took out and the links to elsewhere it added", () => {
    const r = applyEdits("![a](/api/files/a/display) 和 [[real1|x]]\n", [{ old: "![a](/api/files/a/display) 和 [[real1|x]]", new: "看 [這裡](https://a.example)" }], rules);
    expect(r).toMatchObject({ ok: true, notes: { removedMentions: 1, removedImages: 1, addedLinks: 1, dropped: 0 } });
    if (!r.ok) throw new Error("not ok");
    expect(notesLine(r.notes)).toBe("拿掉了 1 個提及、拿掉了 1 張圖、加了 1 個外部連結");
  });

  it("inserts a block after the line where a piece ends, or at the end", () => {
    expect(insertText("# 標題\n\n第一段。\n\n第二段。\n", "新的。", "第一", rules)).toMatchObject({ ok: true, body: "# 標題\n\n第一段。\n\n新的。\n\n第二段。\n" });
    expect(insertText("第一段。", "新的。", undefined, rules)).toMatchObject({ ok: true, body: "第一段。\n\n新的。\n" });
    expect(insertText("", "新的。", undefined, rules)).toMatchObject({ ok: true, body: "新的。\n" });
    expect(insertText("甲\n", "  ", undefined, rules)).toMatchObject({ ok: false });
  });
});
