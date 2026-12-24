import { describe, it, expect } from "vitest";
import { ebookHref, passageLabel } from "../src/links";

describe("passages of books", () => {
  it("names a passage by its book and where in it", () => {
    expect(passageLabel("思考，快與慢", "p.12")).toBe("思考，快與慢 p.12");
    expect(passageLabel("思考，快與慢", "第三章")).toBe("思考，快與慢 · 第三章");
    expect(passageLabel("思考，快與慢", "")).toBe("思考，快與慢");
  });

  it("opens a book, or a book at a passage", () => {
    expect(ebookHref({ id: "b1", bookId: "b1" })).toBe("/books/b1");
    expect(ebookHref({ id: "p1", bookId: "b1" })).toBe("/books/b1?at=p1");
  });
});
