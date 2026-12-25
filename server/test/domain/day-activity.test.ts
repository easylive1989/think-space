import { describe, expect, it } from "vitest";
import { dayBounds, emptyActivity, isEmptyActivity, lastReviewDay } from "../../src/domain/day-activity";

const at = (iso: string) => Date.parse(iso);

describe("a day", () => {
  it("is Taipei's, midnight to midnight", () => {
    expect(dayBounds("2026-12-10")).toEqual([at("2026-12-09T16:00:00Z"), at("2026-12-10T16:00:00Z")]);
  });

  it("is over at 5:00 the next morning", () => {
    expect(lastReviewDay(at("2026-12-11T04:59:00+08:00"))).toBe("2026-12-09");
    expect(lastReviewDay(at("2026-12-11T05:00:00+08:00"))).toBe("2026-12-10");
    expect(lastReviewDay(at("2026-12-11T23:59:00+08:00"))).toBe("2026-12-10");
  });

  it("had nothing only when no part of it has anything", () => {
    expect(isEmptyActivity(emptyActivity("2026-12-10"))).toBe(true);
    expect(isEmptyActivity({ ...emptyActivity("2026-12-10"), spaces: [{ id: "s1", name: "x" }] })).toBe(false);
  });
});
