import { describe, it, expect } from "vitest";
import type { ArticleListItem } from "@think/shared";
import { notesHref, notesOptions } from "../src/books/NotesPicker";

const article = (id: string, title: string) => ({ id, title }) as ArticleListItem;

describe("a book's reading notes picker", () => {
  it("lists only articles whose title has every word typed, ignoring case", () => {
    const found = notesOptions([article("a1", "Atomic Habits 筆記"), article("a2", "別的")], "atomic 筆記");
    expect(found).toEqual([{ kind: "article", id: "a1", title: "Atomic Habits 筆記" }]);
    expect(notesOptions([article("a1", "A"), article("a2", "B")], "")).toHaveLength(2);
  });

  it("shows at most eight", () => {
    const many = Array.from({ length: 20 }, (_, i) => article(`a${i}`, `筆記 ${i}`));
    expect(notesOptions(many, "筆記")).toHaveLength(8);
  });

  it("opens the article in the reader", () => {
    expect(notesHref({ kind: "article", id: "a1" })).toBe("/read/a1");
  });
});
