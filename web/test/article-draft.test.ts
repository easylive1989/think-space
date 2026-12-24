import { describe, expect, it } from "vitest";
import { dropDraft, readDraft, writeDraft } from "../src/reader/article-draft";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

describe("article drafts on this device", () => {
  it("keeps one draft per article until it is dropped", () => {
    const s = memory();
    expect(readDraft(s, "a1")).toBeNull();
    writeDraft(s, "a1", { title: "標題", body: "內文", base: 3, at: 1000 });
    writeDraft(s, "a2", { title: "別篇", body: "x", base: 1, at: 2000 });
    expect(readDraft(s, "a1")).toEqual({ title: "標題", body: "內文", base: 3, at: 1000 });
    dropDraft(s, "a1");
    expect(readDraft(s, "a1")).toBeNull();
    expect(readDraft(s, "a2")?.body).toBe("x");
  });

  it("ignores what is not a draft", () => {
    const s = memory();
    s.setItem("think.articleDraft.a1", "not json");
    expect(readDraft(s, "a1")).toBeNull();
    s.setItem("think.articleDraft.a1", JSON.stringify({ title: "t", body: 5, base: 1, at: 1 }));
    expect(readDraft(s, "a1")).toBeNull();
  });

  it("survives storage that throws or is missing", () => {
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("blocked"); } };
    expect(readDraft(broken, "a1")).toBeNull();
    expect(() => writeDraft(broken, "a1", { title: "", body: "", base: 1, at: 1 })).not.toThrow();
    expect(() => dropDraft(broken, "a1")).not.toThrow();
    expect(readDraft(null, "a1")).toBeNull();
  });
});
