import { describe, it, expect } from "vitest";
import { pictureAt } from "../src/books/epub-picture";

const page = (html: string) => {
  const doc = document.implementation.createHTMLDocument("ch1");
  doc.body.innerHTML = html;
  return doc;
};

describe("pictureAt", () => {
  it("is the picture clicked, with its figure's caption and its alt", () => {
    const doc = page(`<figure><img src="blob:x/1" alt=" 藍色的
      方塊 "/><figcaption>圖 1-1  測試用的圖</figcaption></figure>`);
    expect(pictureAt(doc.querySelector("img"))).toEqual({ src: "blob:x/1", alt: "藍色的 方塊", caption: "圖 1-1 測試用的圖" });
  });

  it("is a picture with no caption or alt too", () => {
    const doc = page(`<p><img src="blob:x/2"/></p>`);
    expect(pictureAt(doc.querySelector("img"))).toEqual({ src: "blob:x/2", alt: "", caption: "" });
  });

  it("is an SVG's image, named by the SVG's title", () => {
    const doc = page(`<svg><title>封面</title><image href="blob:x/3"/></svg>`);
    expect(pictureAt(doc.querySelector("image"))).toEqual({ src: "blob:x/3", alt: "封面", caption: "" });
  });

  it("is none beside a picture, on a picture that is a link, or on one with nothing to show", () => {
    const doc = page(`<p id="words">字</p><a href="ch2.xhtml"><img src="blob:x/4"/></a><svg><image/></svg>`);
    expect(pictureAt(doc.querySelector("#words"))).toBeNull();
    expect(pictureAt(doc.querySelector("a img"))).toBeNull();
    expect(pictureAt(doc.querySelector("image"))).toBeNull();
    expect(pictureAt(null)).toBeNull();
  });
});
