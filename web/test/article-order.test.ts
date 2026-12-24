import { describe, it, expect } from "vitest";
import { articleSort, rememberArticleSort } from "../src/reader/article-order";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

describe("article order", () => {
  it("is newest made first until changed, and remembers a choice and its direction", () => {
    const s = memory();
    expect(articleSort(s)).toEqual({ by: "created", reversed: false });
    rememberArticleSort(s, { by: "name", reversed: false });
    expect(articleSort(s)).toEqual({ by: "name", reversed: false });
    rememberArticleSort(s, { by: "updated", reversed: true });
    expect(articleSort(s)).toEqual({ by: "updated", reversed: true });
    rememberArticleSort(s, { by: "created", reversed: false });
    expect(articleSort(s)).toEqual({ by: "created", reversed: false });
    expect(s.m.size).toBe(0);
  });

  it("keeps a choice saved before there was a direction", () => {
    expect(articleSort({ getItem: (k) => (k === "think.reader.articleOrder" ? "name" : null) })).toEqual({ by: "name", reversed: false });
  });

  it("ignores what it does not know and storage that throws", () => {
    expect(articleSort({ getItem: () => "bogus" })).toEqual({ by: "created", reversed: false });
    expect(articleSort({ getItem: () => { throw new Error("no"); } })).toEqual({ by: "created", reversed: false });
    expect(articleSort(null)).toEqual({ by: "created", reversed: false });
  });
});
