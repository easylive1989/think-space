import { describe, expect, it } from "vitest";
import { namedQuery, splitNamed, withNamed } from "../src/ask/named";

describe("問 AI: what a question names", () => {
  it("finds @ or [[ just before the caret", () => {
    expect(namedQuery("問 @習慣", 5)).toEqual({ query: "習慣", from: 2 });
    expect(namedQuery("@", 1)).toEqual({ query: "", from: 0 });
    expect(namedQuery("看[[原子 習慣", 8)).toEqual({ query: "原子 習慣", from: 1 });
    // an email, a finished word, or the caret elsewhere: none
    expect(namedQuery("a@b.com", 7)).toBeNull();
    expect(namedQuery("@習慣 然後", 6)).toBeNull();
    expect(namedQuery("[[x]] y", 7)).toBeNull();
  });

  it("puts what was picked on a last line of mentions, and reads it back", () => {
    const sent = withNamed("習慣怎麼說", [{ id: "a1", label: "原子[習慣]|筆記" }, { id: "s1", label: "白板" }]);
    expect(sent).toBe("習慣怎麼說\n\n[[a1|原子 習慣 筆記]] [[s1|白板]]");
    expect(splitNamed(sent)).toEqual({ said: "習慣怎麼說", named: [{ id: "a1", label: "原子 習慣 筆記" }, { id: "s1", label: "白板" }] });
    expect(withNamed("問", [])).toBe("問");
    // a last paragraph with words of its own is the owner's
    expect(splitNamed("問\n\n看 [[a1|x]]")).toEqual({ said: "問\n\n看 [[a1|x]]", named: [] });
    expect(splitNamed("只有一段")).toEqual({ said: "只有一段", named: [] });
  });
});
