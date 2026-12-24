import { describe, it, expect } from "vitest";
import { articlePictureAt } from "../src/reader/article-picture";

const body = (html: string) => {
  const el = document.createElement("div");
  el.innerHTML = html;
  return el;
};

describe("articlePictureAt", () => {
  it("is the picture clicked, with its alt", () => {
    const el = body(`<p><img src="https://site.test/api/files/a/display" alt=" 收件匣的
      截圖 "></p>`);
    expect(articlePictureAt(el.querySelector("img"))).toEqual({ src: "https://site.test/api/files/a/display", alt: "收件匣的 截圖", caption: "" });
  });

  it("is none for a picture that is a link, or one in a button, or a click beside a picture", () => {
    const el = body(`<a href="/inbox"><img src="https://site.test/1.png"></a><button><img src="https://site.test/2.png"></button><p>字</p>`);
    const [link, button] = el.querySelectorAll("img");
    expect(articlePictureAt(link!)).toBeNull();
    expect(articlePictureAt(button!)).toBeNull();
    expect(articlePictureAt(el.querySelector("p"))).toBeNull();
    expect(articlePictureAt(null)).toBeNull();
  });
});
