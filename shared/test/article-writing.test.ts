import { describe, expect, it } from "vitest";
import { attachmentBytes, base64Bytes } from "../src/article-writing";

describe("attachment sizes", () => {
  it("counts what a base64 string stands for", () => {
    for (const n of [0, 1, 2, 3, 4, 5, 100]) {
      expect(base64Bytes(Buffer.alloc(n, 7).toString("base64"))).toBe(n);
    }
  });
  it("counts text as UTF-8", () => {
    expect(attachmentBytes({ kind: "text", name: "a.md", text: "中文a" })).toBe(7);
    expect(attachmentBytes({ kind: "pdf", name: "a.pdf", base64: Buffer.alloc(10).toString("base64") })).toBe(10);
  });
});
