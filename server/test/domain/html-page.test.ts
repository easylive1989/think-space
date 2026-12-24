import { describe, it, expect } from "vitest";
import { HTML_PAGE_MAX_BYTES, checkHtmlPage, htmlPageTitle } from "../../src/domain/html-page";

const utf8 = (s: string) => new TextEncoder().encode(s);

describe("html page", () => {
  it("takes a page that is UTF-8 text beginning with a tag, a BOM or white space before it", () => {
    expect(checkHtmlPage(utf8("<!doctype html><title>圖</title><script type=module>1</script>"))).toBeUndefined();
    expect(checkHtmlPage(utf8("\n  <html></html>"))).toBeUndefined();
    expect(checkHtmlPage(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8("<svg></svg>")]))).toBeUndefined();
  });

  it("refuses what is not HTML: other text, binary, NUL, broken UTF-8, nothing", () => {
    expect(checkHtmlPage(utf8("hello <b>"))).toBe("not_html");
    expect(checkHtmlPage(utf8("%PDF-1.7"))).toBe("not_html");
    expect(checkHtmlPage(utf8("<html>\u0000</html>"))).toBe("not_html");
    expect(checkHtmlPage(new Uint8Array([0x3c, 0xff, 0xfe]))).toBe("not_html");
    expect(checkHtmlPage(new Uint8Array())).toBe("not_html");
  });

  it("refuses a page over 5,000,000 bytes", () => {
    expect(HTML_PAGE_MAX_BYTES).toBe(5_000_000);
    const big = new Uint8Array(HTML_PAGE_MAX_BYTES + 1).fill(0x20);
    big[0] = 0x3c;
    expect(checkHtmlPage(big)).toBe("too_large");
  });

  it("is named as asked, else by its <title>, else 互動頁", () => {
    const page = utf8("<html><head><title> 引擎 &amp; 噴嘴 </title></head></html>");
    expect(htmlPageTitle(page, "  我的圖 ")).toBe("我的圖");
    expect(htmlPageTitle(page)).toBe("引擎 & 噴嘴");
    expect(htmlPageTitle(page, "   ")).toBe("引擎 & 噴嘴");
    expect(htmlPageTitle(utf8("<html><body>x</body></html>"))).toBe("互動頁");
    expect(htmlPageTitle(utf8("<title></title>"))).toBe("互動頁");
    expect(htmlPageTitle(page, "長".repeat(300))).toHaveLength(200);
  });

  it("finds the title in linear time, whatever the page (a crafted one must not hold the server)", () => {
    const crafted = utf8("<html>" + "<title".repeat(800_000));
    const started = performance.now();
    expect(htmlPageTitle(crafted)).toBe("互動頁");
    expect(htmlPageTitle(utf8("<title " + "<title ".repeat(500_000)))).toBe("互動頁");
    expect(performance.now() - started).toBeLessThan(1000);
    expect(htmlPageTitle(utf8('<TITLE lang="zh">大寫</Title>'))).toBe("大寫");
    expect(htmlPageTitle(utf8("<titles>不是</titles><title>是</title>"))).toBe("是");
  });

  it("reads a title even when the part looked at ends inside a character", () => {
    // 64,000 bytes: the last 中 (3 bytes) is cut after its first byte
    const page = utf8("<title>名字</title>" + "中".repeat(30_000));
    expect(htmlPageTitle(page)).toBe("名字");
  });
});
