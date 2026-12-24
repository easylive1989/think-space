import { describe, expect, it } from "vitest";
import { kindState, scopeSummary, toggleKind, withinOf } from "../src/ask/scope";

const tops = ["read", "work"];

describe("問 AI's scope", () => {
  it("starts at everything; taking a kind away names the rest", () => {
    expect(kindState(undefined, { folder: "read" })).toBe("on");
    expect(toggleKind(undefined, { folder: "read" }, tops)).toEqual({ folders: ["work", null], spaces: "all", books: "all" });
    expect(toggleKind(undefined, "spaces", tops)).toEqual({ folders: ["read", "work", null], books: "all" });
  });

  it("is everything again once every kind is in", () => {
    const some = toggleKind(undefined, "books", tops);
    expect(toggleKind(some, "books", tops)).toBeUndefined();
    expect(withinOf({ folders: ["work", null, "read"], spaces: "all", books: "all" }, tops)).toBeUndefined();
  });

  it("says when only some of a kind is in, and takes all of it on a click", () => {
    const w = { spaces: ["s1"] };
    expect(kindState(w, "spaces")).toBe("some");
    expect(toggleKind(w, "spaces", tops)).toEqual({ spaces: "all" });
    // a folder under a top folder makes the top one partly in
    expect(kindState({ folders: ["deep"] }, { folder: "read" }, (id) => (id === "deep" ? "read" : undefined))).toBe("some");
    expect(kindState({ folders: [] }, "books")).toBe("off");
  });

  it("is said in a line", () => {
    const names = { folder: (id: string) => ({ read: "讀書", work: "工作" } as Record<string, string>)[id] ?? "?", uncategorized: "未分類" };
    expect(scopeSummary(undefined, names)).toEqual({ all: true, parts: [] });
    expect(scopeSummary({ folders: ["read", null], spaces: ["a", "b"], books: "all" }, names)).toEqual({
      all: false, parts: [{ kind: "folders", names: ["讀書", "未分類"] }, { kind: "spaces", count: 2 }, { kind: "books", count: "all" }],
    });
  });
});
