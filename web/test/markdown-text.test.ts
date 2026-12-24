import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import { markdownAsText, plainText } from "@think/shared";
import { editorExtensions, renderMarkdown } from "../src/cards/markdown";

// labels and search snippets should read like the card: its words as the card renders them, images by their alt text
const shown = (md: string) => {
  const div = document.createElement("div");
  div.innerHTML = renderMarkdown(md);
  div.querySelectorAll("img").forEach((img) => img.replaceWith(img.alt));
  return div.textContent ?? "";
};
const words = (s: string) => s.replace(/\s+/g, "");
const saved = (html: string) => new Editor({ extensions: editorExtensions(), content: html }).getMarkdown();

describe("markdownAsText", () => {
  it.each([
    "<h2>1% 的進步 #tag</h2><p>內文</p>",
    "<p><strong>粗體</strong> 和 <em>斜體</em>、<code>a*b*c</code>、<a href=\"https://e.com/a_b\">連結</a>、snake_case、2 * 3、<s>刪除</s></p>",
    "<p>前<strong>粗<em>斜</em>粗</strong>後，<em>斜<strong>粗</strong></em>後，<strong><em>粗斜</em></strong></p>",
    "<ul><li><p>清單 <strong>一</strong></p><ul><li><p>內層 <em>斜</em></p></li></ul></li></ul><ol><li><p>第一</p></li></ol>",
    "<blockquote><p>引用 <strong>重點</strong></p><pre><code>quoted **code**</code></pre></blockquote>",
    "<pre><code>const x = **1**;</code></pre><hr><p>第一行<br>第二行</p>",
    "<table><tbody><tr><th><p>書名</p></th><th><p>作者</p></th></tr><tr><td><p>快思慢想</p></td><td><p>a | b <strong>粗</strong></p></td></tr></tbody></table>",
    "<p>* 不是清單、# 不是標題、1. 不是數字、&gt; 不是引用、_底線_、\\ 反斜線、a &amp; b &lt; c、[x]</p>",
    "<h3><code>code</code> 與 <strong>「引號」</strong>後面</h3>",
    "<p><s>前<em>重點。</em></s>、<s>刪除</s><strong>「粗體」</strong>、<s>刪除</s><em>（註）</em></p>",
    "<p><a href=\"https://e.com/?q[]=1\">連結</a> 後面 <a href=\"http://[::1]:8080/a\">本機</a></p>",
  ])("reads what the card editor saves as the card shows it: %s", (html) => {
    const md = saved(html);
    expect(words(markdownAsText(plainText(md)))).toBe(words(shown(md)));
  });

  it.each([
    "用 [`Array.prototype.map()`](https://developer.mozilla.org/x) 轉換陣列。",
    "**`npm ci`** 會依照 lock 檔",
    "[![Build Status](https://img.shields.io/x.svg)](https://github.com/x/y/actions) 說明",
    "價格 ~100~ 80 元，~舊的說法~。",
    "看 [[c1|第三章]] 與 {{red|**重要**}}",
    "*foo**bar* 與 **foo*bar**",
    "a | b\n--- | ---\n1 | 2",
    "**拼字錯誤：**當變數，這是**「重點」**的意思",
  ])("reads what the article import and the CLI write as the card shows it: %s", (md) => {
    expect(words(markdownAsText(plainText(md)))).toBe(words(shown(md)));
  });

  // random card text as the editor saves it: the toolbar's marks, alone and together, between plain words. marked
  // pairs some runs of * and ~ next to punctuation its own way, not CommonMark's: there a stray * or ~ is left in a
  // different place, and the words read the same
  it("reads random card text the way the card shows it", () => {
    // mulberry32: exact in doubles, unlike a multiplier this large
    let seed = 20261030;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)]!;
    const WORDS = ["中文", "重點", "快思慢想", "。", "，", "「", "」", "（", "）", "、", "！", "？", "：", "——", "…", "word", "C#",
      "AT&amp;T", "100%", "3~5", " ", "1.", "#", "-", "(", ")", ".", "!", "'", "snake_case", "&lt;b&gt;"];
    const MARKS = [["strong"], ["em"], ["s"], ["code"], ["a"], ["strong", "em"], ["strong", "s"], ["em", "s"]];
    const text = () => Array.from({ length: 1 + Math.floor(rand() * 3) }, () => pick(WORDS)).join("");
    const withMarks = () => pick(MARKS).reduce((html, m) => (m === "a" ? `<a href="https://e.com/a_b">${html}</a>` : `<${m}>${html}</${m}>`), text());
    const inline = () => Array.from({ length: 1 + Math.floor(rand() * 4) }, () => text() + withMarks()).join("") + text();
    const block = () => pick([`<p>${inline()}</p>`, `<h2>${inline()}</h2>`, `<ul><li><p>${inline()}</p></li></ul>`]);
    const editor = new Editor({ extensions: editorExtensions(), content: "" });
    const docs = [...new Set(Array.from({ length: 300 }, () => {
      editor.commands.setContent(block() + block());
      return editor.getMarkdown();
    }))];
    expect(docs.length).toBeGreaterThan(250);
    const differ = docs.filter((md) => words(markdownAsText(plainText(md))) !== words(shown(md)));
    const unmarked = (s: string) => words(s).replace(/[*~]/g, "");
    expect(differ.filter((md) => unmarked(markdownAsText(plainText(md))) !== unmarked(shown(md)))).toEqual([]);
    expect(differ.length).toBeLessThan(docs.length / 15);
  }, 20_000); // thousands of random cards: CI's two CPUs took 5.9s once (2026-12-10)
});

