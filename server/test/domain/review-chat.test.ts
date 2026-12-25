import { describe, expect, it } from "vitest";
import { emptyActivity } from "../../src/domain/day-activity";
import { activityCounts, canReview, inviteDays, knownMentions, reviewChatName, stillAsked } from "../../src/domain/review-chat";

const at = (iso: string) => Date.parse(iso);

describe("which day the owner is asked to review", () => {
  it("is yesterday from 5:00 on, or the day before it: two days at most", () => {
    expect(inviteDays(at("2026-12-23T05:00:00+08:00"))).toEqual(["2026-12-22", "2026-12-21"]);
    expect(inviteDays(at("2026-12-24T04:59:00+08:00"))).toEqual(["2026-12-22", "2026-12-21"]);
    expect(inviteDays(at("2026-12-24T05:00:00+08:00"))).toEqual(["2026-12-23", "2026-12-22"]);
  });

  it("asks again while a review was only started, never once it is done or turned down", () => {
    expect([undefined, { state: "started" as const }, { state: "done" as const }, { state: "dismissed" as const }].map(stillAsked)).toEqual([true, true, false, false]);
  });
});

describe("whether a day can be gone over", () => {
  const now = at("2026-12-23T09:00:00+08:00");
  it("is once it is over and had something", () => {
    expect(canReview("2026-12-22", now, undefined, () => true)).toBe(true);
    expect(canReview("2026-12-22", now, undefined, () => false)).toBe(false);
    expect(canReview("2026-12-23", now, undefined, () => true)).toBe(false);
  });

  it("stays so for a conversation begun, though what the day had is forgotten", () => {
    expect(canReview("2026-10-01", now, { state: "done" }, () => false)).toBe(true);
    expect(canReview("2026-10-01", now, { state: "dismissed" }, () => false)).toBe(false);
  });
});

describe("a review conversation", () => {
  it("is named by its day", () => {
    expect(reviewChatName("2026-12-22")).toBe("12/22 的回顧");
    expect(reviewChatName("2027-01-05")).toBe("1/5 的回顧");
  });

  it("counts what the day had", () => {
    const a = { ...emptyActivity("2026-12-22"), highlights: [{ id: "h", quote: "q", label: "l" }, { id: "h2", quote: "q", label: "l" }] };
    expect(activityCounts(a)).toEqual({ articles: 0, books: 0, spaces: 0, highlights: 2, notes: 0 });
  });

  it("keeps the mentions of what is there, and writes the rest as their words", () => {
    const ok = new Set(["a1"]);
    expect(knownMentions("讀了 [[a1|甲]] 和 [[zz|乙]]。", (ids) => new Set(ids.filter((i) => ok.has(i))))).toBe("讀了 [[a1|甲]] 和 乙。");
  });
});
