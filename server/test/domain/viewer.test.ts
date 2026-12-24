import { describe, it, expect } from "vitest";
import { canSeeArticle, canSeeEbook, canSeeHighlight, canSeeSpace, viewerOf } from "../../src/domain/viewer";

describe("who may see what", () => {
  it("takes a signed-in request for the owner's and any other for a visitor's", () => {
    expect(viewerOf(true)).toBe("owner");
    expect(viewerOf(false)).toBe("visitor");
  });

  it.each([["a space", canSeeSpace], ["an article", canSeeArticle], ["a book", canSeeEbook], ["a highlight", canSeeHighlight]])(
    "shows %s to the owner and not to a visitor", (_, canSee) => {
      expect(canSee(viewerOf(true))).toBe(true);
      expect(canSee(viewerOf(false))).toBe(false);
    });
});
