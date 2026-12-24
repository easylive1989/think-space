import { describe, it, expect } from "vitest";
import { BOOK_COVERS, coverFor } from "../src/pages/book-cover";

describe("coverFor", () => {
  it("gives a space the same cover every time", () => {
    expect(coverFor("sp_abc")).toEqual(coverFor("sp_abc"));
  });

  it("picks from the fixed palette", () => {
    for (const id of ["a", "b", "sp_1", "sp_2", "一本書", ""]) expect(BOOK_COVERS).toContainEqual(coverFor(id));
  });

  it("spreads spaces over several colours", () => {
    const used = new Set(Array.from({ length: 40 }, (_, i) => coverFor(`sp_${i}`).background));
    expect(used.size).toBeGreaterThan(4);
  });
});
