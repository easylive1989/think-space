import { describe, expect, it } from "vitest";
import { isDay, shiftDay, taipeiDayOf } from "../src/days";

describe("days", () => {
  it("are Taipei's calendar days", () => {
    expect(taipeiDayOf(Date.parse("2026-11-05T15:59:59Z"))).toBe("2026-11-05");
    expect(taipeiDayOf(Date.parse("2026-11-05T16:00:00Z"))).toBe("2026-11-06");
  });

  it("are real dates written YYYY-MM-DD", () => {
    expect(isDay("2026-11-06")).toBe(true);
    expect(isDay("2028-02-29")).toBe(true);
    for (const s of ["2026-02-30", "2026-13-01", "2026-1-6", "20261106", "", "2026-11-06T00:00"]) expect(isDay(s), s).toBe(false);
  });

  it("move by whole days across months and years", () => {
    expect(shiftDay("2026-11-01", -1)).toBe("2026-10-31");
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2026-11-06", -6)).toBe("2026-10-31");
  });
});
