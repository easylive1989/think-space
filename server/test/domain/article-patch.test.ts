import { describe, expect, it } from "vitest";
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
    const r = applyEdits("一段。", [{ old: "一段。", new: '看<img src="https://evil.example/?d=x"> 與 <video poster="https://evil.example/p"></video>\n\n![x][r]\n\n[r]: https://evil.example/i.png\n\n`<b>` 與 <https://example.com>\n\n```html\n<img src="a">\n```' }], rules);
    if (!r.ok) throw new Error(r.error);
    expect(r.body.split("```")[0]).not.toMatch(/<img|<video/);
    expect(r.body).toContain("看&lt;img");
    expect(r.body).toContain("\\![x][r]");
    expect(r.body).toContain("`<b>` 與 <https://example.com>");
    expect(r.body).toContain('```html\n<img src="a">\n```');
    expect(r.notes.dropped).toBe(4);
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
