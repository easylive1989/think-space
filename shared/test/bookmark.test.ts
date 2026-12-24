import { describe, it, expect } from "vitest";
import { bookmarkAddress, bookmarkOf, bookmarkQuote, bookmarkLines, shownAddress, MENTION_RE, markdownAsText, type Bookmark } from "../src";

const WIKI = "https://zh.wikipedia.org/zh-tw/%E5%B8%95%E6%96%AF%E5%8D%A1";
const full: Bookmark = { url: WIKI, title: "帕斯卡的賭注 - 維基百科", description: "論證認為，理性的個人應該相信上帝存在。", image: "abc_123" };

describe("bookmarks", () => {
  it("are written as a quote: the marker and address, the picture, the title in bold, the description", () => {
    expect(bookmarkQuote(full)).toBe(
      `> [!BOOKMARK] ${WIKI}\n> ![](/api/files/abc_123/display)\n> **帕斯卡的賭注 - 維基百科**\n> 論證認為，理性的個人應該相信上帝存在。`,
    );
  });

  it("read back what they wrote", () => {
    expect(bookmarkOf(bookmarkLines(full))).toEqual(full);
    const bare: Bookmark = { url: WIKI, title: "", description: "" };
    expect(bookmarkQuote(bare)).toBe(`> [!BOOKMARK] ${WIKI}`);
    expect(bookmarkOf(bookmarkLines(bare))).toEqual(bare);
    const noPicture: Bookmark = { url: WIKI, title: "", description: "只有說明" };
    expect(bookmarkOf(bookmarkLines(noPicture))).toEqual(noPicture);
  });

  it("escape what markdown would take: no mention, colour, link, list or heading comes of a title or description", () => {
    const tricky: Bookmark = {
      url: WIKI, title: "**粗** [[abc|假提及]] {{red|紅}} [連結](https://x.test)", description: "1. 不是清單 # 不是標題 <b>不是標籤</b> \\ 反斜線",
    };
    const md = bookmarkQuote(tricky);
    expect(md).not.toMatch(MENTION_RE);
    expect(md).not.toContain("{{");
    expect(md).not.toContain("<b>");
    expect(bookmarkOf(bookmarkLines(tricky))).toEqual(tricky);
    // a description starting as a list or a heading would end the paragraph
    for (const description of ["- 項目", "+ 項目", "1. 第一", "2) 第二", "# 標題", "> 引言", "=== ", "---"]) {
      expect(bookmarkQuote({ url: WIKI, title: "", description }).split("\n").at(-1)).not.toBe(`> ${description}`);
      expect(bookmarkOf(bookmarkLines({ url: WIKI, title: "", description }))?.description).toBe(description.trim());
    }
  });

  it("keep a title and a description to one line, cut to their limits", () => {
    const b = bookmarkOf(bookmarkLines({ url: WIKI, title: `一\n二\t三  ${"長".repeat(300)}`, description: "說\n明".padEnd(500, "字") }))!;
    expect(b.title.startsWith("一 二 三 長")).toBe(true);
    expect([...b.title]).toHaveLength(200);
    expect(b.description.startsWith("說 明")).toBe(true);
    expect([...b.description]).toHaveLength(300);
  });

  it("are not a quote that is something else", () => {
    expect(bookmarkOf("一般的引言")).toBeNull();
    expect(bookmarkOf("[!BOOKMARK]")).toBeNull();
    expect(bookmarkOf("[!BOOKMARK] 不是網址")).toBeNull();
    expect(bookmarkOf("[!BOOKMARK] javascript:alert(1)")).toBeNull();
    expect(bookmarkOf(`[!BOOKMARK] ${WIKI}\n![](https://evil.test/x.png)`)).toBeNull();
    expect(bookmarkOf(`[!BOOKMARK] ${WIKI}\n**標題**\n說明\n多一行`)).toBeNull();
    expect(bookmarkOf(`[!BOOKMARK] ${WIKI}\n\n說明`)).toBeNull();
    // the marker in any case, spaces around
    expect(bookmarkOf(`  [!bookmark]   ${WIKI}  `)).toEqual({ url: WIKI, title: "", description: "" });
  });

  it("take http(s) addresses without anything markdown or a mention could take", () => {
    expect(bookmarkAddress(` ${WIKI} `)).toBe(WIKI);
    expect(bookmarkAddress("http://example.com")).toBe("http://example.com/");
    expect(bookmarkAddress("https://example.com/a#b")).toBe("https://example.com/a#b");
    // what the address parser escapes itself is safe
    expect(bookmarkAddress("https://x.test/<a>")).toBe("https://x.test/%3Ca%3E");
    expect(bookmarkAddress("https://en.wikipedia.org/wiki/Mercury_(planet)")).toBe("https://en.wikipedia.org/wiki/Mercury_%28planet%29");
    expect(bookmarkAddress("https://x.test/[[a|b]]?q={{red|a}}")).toBe("https://x.test/%5B%5Ba%7Cb%5D%5D?q=%7B%7Bred%7Ca%7D%7D");
    for (const bad of ["", "example.com", "ftp://x.test/", "javascript:alert(1)", "https://x.test/a b",
      "https://user:pw@x.test/", "http://[::1]/", `https://x.test/${"a".repeat(2100)}`]) {
      expect(bookmarkAddress(bad)).toBeUndefined();
    }
  });

  it("show their address decoded, as people read it", () => {
    expect(shownAddress(WIKI)).toBe("https://zh.wikipedia.org/zh-tw/帕斯卡");
    expect(shownAddress("https://x.test/%E0%A4%A")).toBe("https://x.test/%E0%A4%A");
  });

  it("read as their address, title and description in search", () => {
    const text = markdownAsText(bookmarkQuote(full));
    expect(text).not.toContain("BOOKMARK");
    expect(text.split("\n").filter(Boolean)).toEqual([WIKI, "帕斯卡的賭注 - 維基百科", "論證認為，理性的個人應該相信上帝存在。"]);
  });
});
