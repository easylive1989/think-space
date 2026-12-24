import { describe, it, expect } from "vitest";
import { parseRange } from "../src/http/range";

describe("HTTP ranges", () => {
  it("reads one range of a file of a known size", () => {
    expect(parseRange("bytes=0-9", 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange("bytes=90-", 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange("bytes=-1000", 100)).toEqual({ start: 0, end: 99 });
    expect(parseRange("bytes=50-1000", 100)).toEqual({ start: 50, end: 99 });
    expect(parseRange(" bytes = 1 - 2 ", 100)).toEqual({ start: 1, end: 2 });
  });

  it("says when a range lies past the end", () => {
    expect(parseRange("bytes=100-", 100)).toBe("unsatisfiable");
    expect(parseRange("bytes=-0", 100)).toBe("unsatisfiable");
    expect(parseRange("bytes=0-0", 0)).toBe("unsatisfiable");
  });

  it("ignores what it does not serve: several ranges, other units, nonsense", () => {
    for (const h of [undefined, "", "bytes=0-1,4-5", "items=0-1", "bytes=5-2", "bytes=a-b", "bytes=-", "bytes=1.5-2", `bytes=0-${"9".repeat(30)}`]) {
      expect(parseRange(h, 100), String(h)).toBeUndefined();
    }
  });
});
