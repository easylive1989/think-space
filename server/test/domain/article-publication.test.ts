import { describe, it, expect } from "vitest";
import { isPublishedOn, newArticle, setArticlePublication, SUMMARY_MAX } from "../../src/domain/article";

describe("an article's date and summary on the blog", () => {
  it("are set without an edit: the version and the time it was edited stay", () => {
    const a = newArticle("a1", { title: "文章", body: "內文" }, 5);
    const set = setArticlePublication(a, { publishedOn: "2017-03-05", summary: "  一段摘要  " });
    expect(set).toEqual({ ...a, publishedOn: "2017-03-05", summary: "一段摘要" });
    expect(setArticlePublication(set, { summary: null })).toEqual({ ...a, publishedOn: "2017-03-05" });
    expect(setArticlePublication(set, { publishedOn: null, summary: "" })).toEqual(a);
  });

  it("takes only real dates", () => {
    expect(isPublishedOn("2024-02-29")).toBe(true);
    for (const bad of ["2023-02-29", "2024-13-01", "24-01-01", "2024-1-1", "2024-01-01T00:00"]) expect(isPublishedOn(bad)).toBe(false);
    expect(SUMMARY_MAX).toBe(1000);
  });
});
