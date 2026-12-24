import { describe, expect, it } from "vitest";
import { dayBounds, emptyActivity, reviewDayOf, reviewDue, reviewMarkdown, reviewTitle, type DayActivity } from "../../src/domain/daily-review";

const at = (iso: string) => Date.parse(iso);

describe("the day a review covers", () => {
  it("is a Taipei day, midnight to midnight", () => {
    expect(dayBounds("2026-12-10")).toEqual([at("2026-12-09T16:00:00Z"), at("2026-12-10T16:00:00Z")]);
  });

  it("is yesterday's once it is 5:00 in Taipei, and only while yesterday has none", () => {
    const none = () => false;
    expect(reviewDue(at("2026-12-10T20:59:00Z"), none)).toBe("2026-12-09"); // 04:59 on the 11th: the one due at 5:00 on the 10th
    expect(reviewDue(at("2026-12-10T20:59:00Z"), (d) => d === "2026-12-09")).toBeUndefined();
    expect(reviewDue(at("2026-12-10T21:00:00Z"), none)).toBe("2026-12-10"); // 05:00
    expect(reviewDue(at("2026-12-11T15:59:00Z"), none)).toBe("2026-12-10"); // 23:59, the server was down at 5:00
    expect(reviewDue(at("2026-12-10T21:00:00Z"), (d) => d === "2026-12-10")).toBeUndefined();
  });

  it("is of that same day when made at an evening hour, the day starting at that hour of the day before", () => {
    const evening = { enabled: true, hour: 21 };
    expect(dayBounds("2026-12-10", evening)).toEqual([at("2026-12-09T13:00:00Z"), at("2026-12-10T13:00:00Z")]);
    expect(reviewDayOf(at("2026-12-10T12:59:00Z"), evening)).toBe("2026-12-10"); // 20:59
    expect(reviewDayOf(at("2026-12-10T13:00:00Z"), evening)).toBe("2026-12-11"); // 21:00: the next day's
    expect(reviewDayOf(at("2026-12-10T13:00:00Z"))).toBe("2026-12-10");
    const none = () => false;
    expect(reviewDue(at("2026-12-10T12:59:00Z"), none, evening)).toBe("2026-12-09"); // 20:59: the one due yesterday
    expect(reviewDue(at("2026-12-10T13:00:00Z"), none, evening)).toBe("2026-12-10");
    expect(reviewDue(at("2026-12-10T13:00:00Z"), (d) => d === "2026-12-10", evening)).toBeUndefined();
    expect(reviewDue(at("2026-12-11T04:00:00Z"), none, { enabled: true, hour: 11 })).toBe("2026-12-10"); // 12:00: a morning hour
  });

  it("is never due while reviews are off", () => {
    expect(reviewDue(at("2026-12-10T21:00:00Z"), () => false, { enabled: false, hour: 5 })).toBeUndefined();
  });

  it("is titled with its date and weekday", () => {
    expect(reviewTitle("2026-12-10")).toBe("12/10（四）的回顧");
    expect(reviewTitle("2026-12-13")).toBe("12/13（日）的回顧");
  });
});

const full: DayActivity = {
  day: "2026-12-10",
  articles: [
    { id: "a1", title: "資料一致性 [上]", place: { kind: "inbox", skipped: false, daysLeft: 27 } },
    { id: "a2", title: "Rust", place: { kind: "inbox", skipped: true, daysLeft: 30 } },
    { id: "a3", title: "SQLite", place: { kind: "docs", folderPath: "讀書", kept: true } },
    { id: "a4", title: "讀書會|筆記", place: { kind: "docs", folderPath: "", kept: false } },
    { id: "a5", title: "Go (語言)", place: { kind: "gone", skipped: true, url: "https://example.com/go (1)" } },
    { id: "a6", title: "沒有網址 *的*", place: { kind: "gone", skipped: true } },
    { id: "a7", title: "放太久", place: { kind: "gone", skipped: false, url: "javascript:alert(1)" } },
  ],
  books: [{ id: "b1", title: "第五項修練", percent: 42, fromPercent: 31 }, { id: "b2", title: "快思慢想", percent: 10, fromPercent: 10 }],
  spaces: [{ id: "s1", name: "系統思考", kind: "loops" }, { id: "s2", name: "架構" }],
  highlights: [{ id: "h1", quote: "# 結構影響行為。\n第二行", label: "第五項修練 p.53" }],
  notes: [{ id: "a4", title: "讀書會|筆記", made: true }, { id: "n2", title: "舊筆記", made: false }],
};

describe("a review", () => {
  it("lists what was read, each opening where it is", () => {
    const md = reviewMarkdown(full);
    expect(md).toContain("讀了 7 篇文章、2 本書，開了 2 個白板，畫了 1 條線，寫了 2 篇筆記。");
    expect(md).toContain("## 讀過的文章（2）\n\n- [[a3|SQLite]]");
    expect(md).toContain("## 收件匣讀過的（5）\n\n- [資料一致性");
    expect(md.indexOf("## 收件匣讀過的")).toBeGreaterThan(md.indexOf("## 讀過的文章"));
    expect(md.indexOf("## 收件匣讀過的")).toBeLessThan(md.indexOf("## 書"));
    expect(md).toContain("- [資料一致性 \\[上\\]](/inbox/read/a1) · {{orange|還在收件匣，還剩 27 天}}");
    expect(md).toContain("- [Rust](/inbox/read/a2) · {{gray|已略過}}");
    // gone from the inbox (deleted an hour after a skip, or after its thirty days): the original page, if it has one
    expect(md).toContain("- [Go (語言)](https://example.com/go%20%281%29) · {{gray|已略過}}");
    expect(md).toContain("- 沒有網址 \\*的\\* · {{gray|已略過}}");
    expect(md).toContain("- 放太久 · {{gray|已離開收件匣}}");
    expect(md).not.toContain("javascript:");
    expect(md).toContain("- [[a3|SQLite]] · 文件 › 讀書 {{green|已放到文件}}");
    expect(md).toContain("- [[a4|讀書會｜筆記]] · 文件 › 未分類");
    expect(md).toContain("- [[b1|第五項修練]] · 讀到 42%（這天從 31% 開始）");
    expect(md).toContain("- [[b2|快思慢想]] · 讀到 10%");
    expect(md).toContain("- [[s1|系統思考]] · 系統循環圖");
    expect(md).toContain("- [[s2|架構]] · 自由白板");
    expect(md).toContain("> \\# 結構影響行為。\n> 第二行\n\n— [[h1|第五項修練 p.53]]");
    expect(md).toContain("- [[a4|讀書會｜筆記]] · 新增");
    expect(md).toContain("- [[n2|舊筆記]] · 修改");
  });

  it("leaves out what the day had none of", () => {
    const md = reviewMarkdown({ ...emptyActivity("2026-12-10"), spaces: [{ id: "s1", name: "x" }] });
    expect(md).toBe("開了 1 個白板。\n\n## 白板（1）\n\n- [[s1|x]] · 自由白板\n");
  });

  it("says how many more highlights there were past the first fifty", () => {
    const highlights = Array.from({ length: 53 }, (_, i) => ({ id: `h${i}`, quote: `q${i}`, label: "書" }));
    const md = reviewMarkdown({ ...emptyActivity("2026-12-10"), highlights });
    expect(md).toContain("[[h49|書]]");
    expect(md).not.toContain("[[h50|書]]");
    expect(md).toContain("…還有 3 條");
  });
});
