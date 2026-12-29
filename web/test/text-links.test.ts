import { describe, expect, it } from "vitest";
import { renderSticky } from "../src/cards/markdown";
import { renderQuoteCard } from "../src/cards/quote-card";
import { asStored } from "../src/cards/mention-html";

const links = (text: string) => {
  const box = document.createElement("div");
  box.innerHTML = renderSticky(text);
  return [...box.querySelectorAll("a.card-link")].map((a) => [a.textContent, a.getAttribute("href")]);
};
const words = (text: string) => {
  const box = document.createElement("div");
  box.innerHTML = renderSticky(text);
  return box.textContent;
};

describe("links in a sticky note", () => {
  it("shows [text](address) as its text, opened in a new tab with no hold on this one", () => {
    const box = document.createElement("div");
    box.innerHTML = renderSticky("from [Jean <Lee>](https://example.com/a?b=1&c=2) by");
    const a = box.querySelector("a")!;
    expect([a.textContent, a.getAttribute("href"), a.target, a.rel, a.getAttribute("draggable")])
      .toEqual(["Jean <Lee>", "https://example.com/a?b=1&c=2", "_blank", "noopener noreferrer", "false"]);
    expect(box.textContent).toBe("from Jean <Lee> by");
  });

  it("links an address on its own, without the words or punctuation after it", () => {
    const u = "https://example.com/a";
    for (const after of ["", "，很好", "。", "這篇", ".", "), ok", " x", "」"]) {
      expect(links(`看 ${u}${after}`), after).toEqual([[u, u]]);
      expect(words(`看 ${u}${after}`)).toBe(`看 ${u}${after}`);
    }
  });

  it("keeps brackets that belong to an address", () => {
    const u = "https://en.wikipedia.org/wiki/Bias_(statistics)";
    expect(links(`(${u})`)).toEqual([[u, u]]);
    expect(links(`[偏誤](${u})。`)).toEqual([["偏誤", u]]);
  });

  it("leaves other schemes and broken addresses as typed", () => {
    for (const text of ["[x](javascript:alert(1))", "[x](data:text/html,1)", "[x](/api/me)", "javascript:alert(1)", "https://", "[x](https://)", "[ ](https://example.com", "![x](javascript:alert(1))", '<a href="https://example.com" onclick="x()">x</a>']) {
      const box = document.createElement("div");
      box.innerHTML = renderSticky(text);
      expect(box.textContent, text).toBe(text);
      for (const a of box.querySelectorAll("a")) expect(a.getAttribute("href"), text).toMatch(/^https:\/\/example\.com/);
      expect(box.querySelector("[onclick]")).toBeNull();
    }
  });

  it("works beside mentions and inside colors", () => {
    expect(links("[[a|甲]] {{red|見 [文](https://example.com/1)}} https://example.com/2"))
      .toEqual([["文", "https://example.com/1"], ["https://example.com/2", "https://example.com/2"]]);
    expect(renderSticky("[[a|甲]](https://example.com)")).toContain('data-mention="a"');
  });

  it("leaves the title and a highlight's quote as written", () => {
    expect(renderSticky("", undefined, "https://example.com")).not.toContain("<a");
    expect(renderQuoteCard("[x](https://example.com)", false, asStored)).not.toContain("<a");
  });
});
