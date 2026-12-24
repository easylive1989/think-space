import { describe, it, expect } from "vitest";
import { elementLabel, extractLinks } from "@think/shared";

describe("links", () => {
  it("extracts mentions in order without duplicates", () => {
    expect(extractLinks({ kind: "sticky", text: "看 [[b|乙]] 和 [[a|甲]] 再看 [[b|乙]]", data: {} }))
      .toEqual([{ to: "b", type: "mention" }, { to: "a", type: "mention" }]);
  });

  it("extracts mentions written inside table cells, where the | is escaped", () => {
    expect(extractLinks({ kind: "sticky", text: "| 卡 |\n| --- |\n| [[a\\|甲]] |", data: {} }))
      .toEqual([{ to: "a", type: "mention" }]);
  });

  it("extracts both bound ends of an arrow", () => {
    expect(extractLinks({ kind: "shape", text: "", data: { type: "arrow", startBinding: { elementId: "c1" }, endBinding: { elementId: "c2" } } }))
      .toEqual([{ to: "c1", type: "arrow" }, { to: "c2", type: "arrow" }]);
    expect(extractLinks({ kind: "shape", text: "", data: { type: "arrow", startBinding: null, endBinding: { elementId: "c2" } } }))
      .toEqual([{ to: "c2", type: "arrow" }]);
    expect(extractLinks({ kind: "shape", text: "", data: { type: "line" } })).toEqual([]);
  });

  it("ignores malformed mentions", () => {
    expect(extractLinks({ kind: "sticky", text: "[[bad id|x]] [[ok|]] [[x]]", data: {} })).toEqual([{ to: "ok", type: "mention" }]);
  });

  it("names untitled images and frames in words", () => {
    expect(elementLabel({ kind: "image", text: "" })).toBe("未命名圖片");
    expect(elementLabel({ kind: "frame", text: "" })).toBe("未命名框");
    expect(elementLabel({ kind: "image", text: "書頁 12" })).toBe("書頁 12");
  });

  it("labels elements", () => {
    expect(elementLabel({ kind: "sticky", text: "\n  第一行重點  \n第二行" })).toBe("第一行重點");
    expect(elementLabel({ kind: "shape", text: "" })).toBe("[shape]");
    expect(elementLabel({ kind: "sticky", text: "x".repeat(300) }).length).toBe(100);
  });

  it("labels a sticky note by its plain text, # and all", () => {
    expect(elementLabel({ kind: "sticky", text: "## 不是標題" })).toBe("## 不是標題");
  });
});
