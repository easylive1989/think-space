import { describe, expect, it } from "vitest";
import { articleParts, partHash } from "../src/article-history";

describe("articleParts", () => {
  const bodies = [
    "", "one", "one\n\ntwo", "one\n\n\n\ntwo\n", "\n\nlead", "a\n\nb\n\n", "  x  \n\n- a\n- b\n\n```\ncode\n\n\nmore\n```",
    "中文段落\r\n\r\n第二段", "only\n",
  ];
  it("puts a body back together word for word", () => {
    for (const b of bodies) expect(articleParts(b).join("")).toBe(b);
  });
  it("cuts after each run of blank lines", () => {
    expect(articleParts("one\n\ntwo\n\n\nthree")).toEqual(["one\n\n", "two\n\n\n", "three"]);
  });
  it("leaves an unchanged paragraph the same part, so it is kept once", () => {
    const a = articleParts("intro\n\nmiddle\n\nend");
    const b = articleParts("intro\n\nmiddle changed\n\nend");
    expect(a[0]).toBe(b[0]);
    expect(a[2]).toBe(b[2]);
  });
});

describe("partHash", () => {
  it("is the same for the same words, a safe integer, and differs for others", () => {
    expect(partHash("段落")).toBe(partHash("段落"));
    expect(Number.isSafeInteger(partHash("x"))).toBe(true);
    expect(partHash("a")).not.toBe(partHash("b"));
  });
});
