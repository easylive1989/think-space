import { describe, it, expect } from "vitest";
import { embedPath, isOpenMessage } from "../src/embed/embed-messages";

describe("an embedded board's frame", () => {
  it("is at the board's own address", () => {
    expect(embedPath("sp_1")).toBe("/embed/sp_1");
  });

  it("asks the article's page to open places of the site alone", () => {
    expect(isOpenMessage({ type: "think:open", to: "/s/sp_2?focus=e1" })).toBe(true);
    for (const to of ["//evil.test/x", "https://evil.test/", "javascript:alert(1)", "/\\evil.test", 3, undefined]) {
      expect(isOpenMessage({ type: "think:open", to })).toBe(false);
    }
    expect(isOpenMessage({ type: "other", to: "/s/x" })).toBe(false);
    expect(isOpenMessage(null)).toBe(false);
  });
});
