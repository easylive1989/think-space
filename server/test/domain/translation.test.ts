import { describe, it, expect } from "vitest";
import { protect, restore, splitForTranslation, joinTranslated, mentionIdsMissing } from "../../src/domain/translation";

const roundTrip = (s: string) => {
  const p = protect(s);
  const r = restore(p.text, p.slots, p.text);
  return { p, r };
};

describe("protecting what must not be translated", () => {
  it("keeps a quote's color line, so it is not translated (`> [!注意]`)", () => {
    const { p, r } = roundTrip("> [!WARNING]\n> Be careful.\n\n> > [!note]\n> > Inner.");
    expect(p.text).toBe("⟦0⟧\n> Be careful.\n\n⟦1⟧\n> > Inner.");
    expect(r).toEqual({ ok: true, text: "> [!WARNING]\n> Be careful.\n\n> > [!note]\n> > Inner." });
    expect(protect("> A [!NOTE] in words").text).toBe("> A [!NOTE] in words");
  });

  it("keeps a bookmark's marker line whole; its title and description are translated (文章的書籤)", () => {
    const src = "> [!BOOKMARK] https://example.com/a\n> ![](/api/files/abc/display)\n> **Pascal's wager**\n> An argument\\.";
    const { p, r } = roundTrip(src);
    expect(p.text).toBe("⟦0⟧\n> ⟦1⟧\n> **Pascal's wager**\n> An argument\\.");
    expect(r).toEqual({ ok: true, text: src });
  });

  it("keeps an embedded board's line whole (文章裡的白板)", () => {
    const src = "Before.\n\n> [!BOARD] [[sp_1|]]\n\nAfter.";
    const { p, r } = roundTrip(src);
    expect(p.text).toBe("Before.\n\n⟦0⟧\n\nAfter.");
    expect(r).toEqual({ ok: true, text: src });
  });

  it("keeps formulas whole, inline and blocks (文章裡的數學公式), but not money", () => {
    const src = "The root $\\sqrt{a}$ is small.\n\n$$\n\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}\n$$\n\nCosts $100 and $200.";
    const { p, r } = roundTrip(src);
    expect(p.text).toBe("The root ⟦0⟧ is small.\n\n⟦1⟧\n\nCosts $100 and $200.");
    expect(r).toEqual({ ok: true, text: src });
  });

  it("takes out code, mentions, images, link addresses, bare addresses, escapes, colour marks, times and tags", () => {
    const src = [
      "Intro with `inline code` and [[abc123|Chapter 3]] here.",
      "",
      "```js",
      "const x = 1;",
      "",
      "console.log(x);",
      "```",
      "",
      "![a cat](https://img.test/cat.png) see [the docs](https://docs.test/a?b=1 \"Title\") or https://bare.test/x.",
      "",
      "Escaped \\[[not a mention]] and \\{{red|no}}; {{red|important words}} matter, =={yellow}marked words== too.",
      "",
      "## Transcript",
      "",
      "**1:05** · hello there<br>",
    ].join("\n");
    const { p, r } = roundTrip(src);
    for (const kept of ["inline code", "abc123", "const x", "cat.png", "docs.test", "bare.test", "\\[[", "\\{{", "{{red|", "}}", "=={yellow}", "==", "**1:05**", "<br>", "## Transcript"]) {
      expect(p.text).not.toContain(kept);
    }
    expect(p.text).toContain("the docs");
    expect(p.text).toContain("important words");
    expect(p.text).toContain("marked words");
    expect(p.text).toContain("hello there");
    expect(r).toEqual({ ok: true, text: src });
  });

  it("takes out code spans with backticks inside, addresses with parentheses, reference links and indented fences", () => {
    const src = [
      "Use `` a`b `` here and [wiki](https://en.test/Foo_(bar)) and ![pic](https://img.test/a_(1).png).",
      "",
      "Read [the docs][d] today.",
      "",
      "[d]: https://docs.test/x \"Docs title\"",
      "",
      "1. Step",
      "",
      "    ```sh",
      "    echo hello world",
      "    ```",
    ].join("\n");
    const { p, r } = roundTrip(src);
    for (const kept of ["a`b", "`", "(bar)", "Foo_", "a_(1)", "[d]", "Docs title", "echo hello"]) expect(p.text).not.toContain(kept);
    expect(p.text).toContain("Use ");
    expect(p.text).toContain("the docs");
    expect(r).toEqual({ ok: true, text: src });
  });

  it("keeps a literal placeholder mark of the source out of the way", () => {
    const { p, r } = roundTrip("a ⟦0⟧ b [[x|y]]");
    expect(p.slots.length).toBe(3);
    expect(r).toEqual({ ok: true, text: "a ⟦0⟧ b [[x|y]]" });
  });

  it("puts the protected pieces back into a translation", () => {
    const p = protect("See [[abc|Chapter]] and `x`.");
    expect(p.text).toBe("See ⟦0⟧ and ⟦1⟧.");
    expect(restore("請見 ⟦0⟧ 與 ⟦1⟧。", p.slots, p.text)).toEqual({ ok: true, text: "請見 [[abc|Chapter]] 與 `x`。" });
  });

  it("fails when a placeholder of the part is lost, repeated or made up", () => {
    const p = protect("A `x` B `y`");
    expect(restore("甲 ⟦0⟧ 乙", p.slots, p.text).ok).toBe(false);
    expect(restore("甲 ⟦0⟧ ⟦0⟧ 乙 ⟦1⟧", p.slots, p.text).ok).toBe(false);
    expect(restore("甲 ⟦0⟧ 乙 ⟦1⟧ ⟦7⟧", p.slots, p.text).ok).toBe(false);
  });

  it("refuses a translation that brings a link, image, mention, address or tag of its own", () => {
    const p = protect("See [[abc|Chapter]] at [the site](https://example.com).");
    const ok = (t: string) => restore(t, p.slots, p.text).ok;
    expect(ok("請見 ⟦0⟧，在 ⟦1⟧。")).toBe(true);
    expect(ok("請見 ⟦0⟧，在 ⟦1⟧。a < b 且 c > d，4 <5")).toBe(true);
    for (const bad of [
      "請見 ⟦0⟧，在 ⟦1⟧。[更多](https://evil.example/)",
      "請見 ⟦0⟧，在 ⟦1⟧。![圖](https://evil.example/a.png)",
      "請見 ⟦0⟧，在 ⟦1⟧。[[other-id|別的]]",
      "請見 ⟦0⟧，在 ⟦1⟧。https://evil.example/x",
      "請見 ⟦0⟧，在 ⟦1⟧。<img src=x>",
      "請見 ⟦0⟧，在 ⟦1⟧。<a href=\"https://evil.example\">x</a>",
    ]) expect(ok(bad), bad).toBe(false);
  });

  it("takes out a link's address with escaped parentheses whole", () => {
    const p = protect("A [tool](https://x.io/?sql=json_object\\(%27a%27%2C+\\(json_array\\(1%29%29%29\\)) here.");
    expect(p.text).toBe("A [tool⟦0⟧ here.");
    expect(p.slots).toEqual(["](https://x.io/?sql=json_object\\(%27a%27%2C+\\(json_array\\(1%29%29%29\\))"]);
  });

  it("lets a translation keep a link-like shape the source part has, but not bring one more", () => {
    // what the clipper made of a link to a link, in an article that could never be translated (2026-11-18)
    const src = "build me \\[this bonus tool\\]([https://d.io/?sql=select+json\\_object(%27a%27%2C+(select+json\\_array(1%29%29%29)](https://d.io/?sql=select+json_object\\(%27a%27%2C+\\(select+json_array\\(1%29%29%29\\)) for comparing.";
    const { p, r } = roundTrip(src);
    expect(r).toEqual({ ok: true, text: src });
    expect(restore(p.text.replace("build me", "幫我做") + " [更多](", p.slots, p.text).ok).toBe(false);
    expect(restore(p.text.replace("build me", "幫我做") + " https://evil.example/", p.slots, p.text).ok).toBe(false);
  });

  it("checks only the placeholders the part has", () => {
    const p = protect("A `x`\n\nB `y`");
    expect(restore("乙 ⟦1⟧", p.slots, "B ⟦1⟧")).toEqual({ ok: true, text: "乙 `y`" });
  });
});

describe("splitting an article into parts", () => {
  const texts = (parts: { text: string }[]) => parts.map((p) => p.text);
  const rejoin = (parts: { text: string; sep: string }[]) => joinTranslated(parts.map((p) => p.text), parts);

  it("keeps a short text in one part", () => {
    expect(texts(splitForTranslation("one\n\ntwo", 100))).toEqual(["one\n\ntwo"]);
  });

  it("groups paragraphs up to the size", () => {
    const paras = Array.from({ length: 10 }, (_, i) => `${"word ".repeat(18)}${i}`);
    const parts = splitForTranslation(paras.join("\n\n"), 250);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.text.length <= 250)).toBe(true);
    expect(rejoin(parts)).toBe(paras.join("\n\n"));
  });

  it("splits a paragraph that is too long by its sentences, and joins it back as one paragraph", () => {
    const long = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
    const parts = splitForTranslation(`Before.\n\n${long}\n\nAfter.`, 200);
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.every((p) => p.text.length <= 200)).toBe(true);
    expect(rejoin(parts)).toBe(`Before.\n\n${long}\n\nAfter.`);
  });

  it("splits a block of many lines (a table, a list) only between its lines", () => {
    const table = ["| a | b |", "| --- | --- |", ...Array.from({ length: 40 }, (_, i) => `| Cell one. Next sentence ${i} | b |`)].join("\n");
    const parts = splitForTranslation(`Intro.\n\n${table}`, 300);
    expect(parts.length).toBeGreaterThan(2);
    for (const p of parts.slice(1)) expect(p.text.split("\n").every((l) => l.startsWith("| ") && l.endsWith(" |"))).toBe(true);
    expect(rejoin(parts)).toBe(`Intro.\n\n${table}`);
  });

  it("drops nothing but runs of blank lines", () => {
    expect(texts(splitForTranslation("\n\na\n\n\n\nb\n", 1))).toEqual(["a", "b"]);
  });
});

describe("mentions kept by a translation", () => {
  it("lists the mentioned ids the translation lost", () => {
    expect(mentionIdsMissing("[[a|A]] [[b|B]] [[a|again]]", "[[a|甲]]")).toEqual(["b"]);
    expect(mentionIdsMissing("[[a|A]]", "[[a\\|甲]]")).toEqual([]);
  });
});
