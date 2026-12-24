import { describe, expect, it } from "vitest";
import { pagePreview } from "../src/infrastructure/web/page-preview";

const page = (head: string) => `<!doctype html><html><head><meta charset="utf-8">${head}</head><body><h1>內文</h1></body></html>`;
const URL_ = "https://zh.wikipedia.org/wiki/%E5%B8%95";

describe("a page's preview", () => {
  it("takes Open Graph's title, description and picture first", () => {
    expect(pagePreview(page(`<title>標籤的標題</title><meta name="description" content="一般說明">
      <meta property="og:title" content="帕斯卡的賭注 - 維基百科"><meta property="og:description" content="論證認為…">
      <meta property="og:image" content="https://upload.wikimedia.org/a.jpg">`), URL_)).toEqual({
      title: "帕斯卡的賭注 - 維基百科", description: "論證認為…", imageUrl: "https://upload.wikimedia.org/a.jpg",
    });
  });

  it("falls back on Twitter's, then the page's own title and description", () => {
    expect(pagePreview(page(`<title> 標籤的 &amp; 標題 </title><meta name="twitter:description" content="推特說明">
      <meta name="twitter:image" content="/img/b.png">`), URL_)).toEqual({
      title: "標籤的 & 標題", description: "推特說明", imageUrl: "https://zh.wikipedia.org/img/b.png",
    });
    expect(pagePreview(page(`<title>只有標題</title><meta name="Description" content=" 頁面 \n 說明 ">`), URL_)).toEqual({
      title: "只有標題", description: "頁面 說明",
    });
  });

  it("names nothing a page does not", () => {
    expect(pagePreview("<p>沒有 head</p>", URL_)).toEqual({ title: "", description: "" });
  });

  it("takes only a picture on http(s)", () => {
    for (const bad of ["javascript:alert(1)", "data:image/png;base64,AAAA", "ftp://x.test/a.png"]) {
      expect(pagePreview(page(`<meta property="og:image" content="${bad}">`), URL_).imageUrl).toBeUndefined();
    }
    expect(pagePreview(page(`<meta property="og:image:secure_url" content="https://x.test/s.png">`), URL_).imageUrl).toBe("https://x.test/s.png");
  });
});
