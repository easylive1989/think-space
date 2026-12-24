import { describe, it, expect } from "vitest";
import { buildEmbed, EMBED_SIZE, embedText, indicesAfter, parseEmbedUrl } from "../src";

const data = (el: { data: unknown }) => el.data as Record<string, any>;

describe("parseEmbedUrl", () => {
  it("recognises the usual YouTube links", () => {
    const id = "dQw4w9WgXcQ";
    for (const url of [
      `https://www.youtube.com/watch?v=${id}`,
      `https://youtube.com/watch?v=${id}&list=PL123`,
      `https://m.youtube.com/watch?v=${id}`,
      `https://youtu.be/${id}`,
      `https://www.youtube.com/shorts/${id}`,
      `https://www.youtube.com/embed/${id}`,
      `https://www.youtube.com/live/${id}`,
      `https://www.youtube-nocookie.com/embed/${id}`,
      `  https://youtu.be/${id}?si=abc  `,
    ]) {
      expect(parseEmbedUrl(url), url).toMatchObject({ kind: "youtube", videoId: id });
    }
  });

  it("keeps a video's start time in seconds", () => {
    const id = "dQw4w9WgXcQ";
    expect(parseEmbedUrl(`https://youtu.be/${id}?t=90`)).toMatchObject({ start: 90 });
    expect(parseEmbedUrl(`https://youtu.be/${id}?t=90s`)).toMatchObject({ start: 90 });
    expect(parseEmbedUrl(`https://www.youtube.com/watch?v=${id}&t=1m30s`)).toMatchObject({ start: 90 });
    expect(parseEmbedUrl(`https://www.youtube.com/watch?v=${id}&t=1h2m3s`)).toMatchObject({ start: 3723 });
    expect(parseEmbedUrl(`https://www.youtube.com/embed/${id}?start=42`)).toMatchObject({ start: 42 });
    expect(parseEmbedUrl(`https://youtu.be/${id}`)).not.toHaveProperty("start");
    expect(parseEmbedUrl(`https://youtu.be/${id}?t=abc`)).not.toHaveProperty("start");
  });

  it("treats other YouTube pages and other sites as web pages", () => {
    expect(parseEmbedUrl("https://www.youtube.com/@channel")).toMatchObject({ kind: "web", host: "www.youtube.com" });
    expect(parseEmbedUrl("https://www.youtube.com/watch?v=short")).toMatchObject({ kind: "web" });
    expect(parseEmbedUrl("https://notyoutube.com/watch?v=dQw4w9WgXcQ")).toMatchObject({ kind: "web" });
    expect(parseEmbedUrl("http://example.com/a b")).toEqual({ kind: "web", url: "http://example.com/a%20b", host: "example.com" });
  });

  it("refuses anything that is not an http(s) link", () => {
    for (const url of ["", "example.com", "javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd", "thinkspace://card/a", "ftp://x.org"]) {
      expect(parseEmbedUrl(url), url).toBeNull();
    }
  });
});

describe("embed elements", () => {
  it("puts the title first so it is the mention label, and the link second so it is searchable", () => {
    expect(embedText("作者訪談", "https://youtu.be/x")).toBe("作者訪談\nhttps://youtu.be/x");
    expect(embedText("  ", "https://youtu.be/x")).toBe("https://youtu.be/x");
  });

  it("builds an embeddable the canvas recognises", () => {
    const [index] = indicesAfter(null, 1);
    const e = buildEmbed({ url: " https://youtu.be/dQw4w9WgXcQ ", title: "訪談", x: 10, y: 20, index: index! });
    expect(e).toMatchObject({ kind: "embed", text: "訪談\nhttps://youtu.be/dQw4w9WgXcQ" });
    expect(data(e)).toMatchObject({
      id: e.id, type: "embeddable", x: 10, y: 20, width: EMBED_SIZE.youtube.width, height: EMBED_SIZE.youtube.height,
      link: "https://youtu.be/dQw4w9WgXcQ", customData: { title: "訪談" }, index, isDeleted: false, frameId: null,
    });
    const web = buildEmbed({ url: "https://example.com", x: 0, y: 0, width: 300, index: null });
    expect(web.text).toBe("https://example.com/");
    expect(data(web)).toMatchObject({ width: 300, height: EMBED_SIZE.web.height, customData: {} });
  });

  it("refuses a link it cannot embed", () => {
    expect(() => buildEmbed({ url: "javascript:alert(1)", x: 0, y: 0, index: null })).toThrow();
  });
});
