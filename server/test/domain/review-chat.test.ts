import { describe, expect, it } from "vitest";
import { emptyActivity } from "../../src/domain/daily-review";
import { REVIEW_INVITE_MS, activityCounts, inviteDay, knownMentions, reviewChatName } from "../../src/domain/review-chat";

const settings = { enabled: true, hour: 5, invite: true };
const madeAt = Date.parse("2026-12-23T05:00:00+08:00");
const latest = { day: "2026-12-22", madeAt };

describe("which day the owner is asked to review", () => {
  it("is the newest review with something in it, while it is two days old at most", () => {
    expect(inviteDay(latest, undefined, settings, madeAt + 60_000)).toBe("2026-12-22");
    expect(inviteDay(latest, undefined, settings, madeAt + REVIEW_INVITE_MS)).toBe("2026-12-22");
    expect(inviteDay(latest, undefined, settings, madeAt + REVIEW_INVITE_MS + 1)).toBeUndefined();
    expect(inviteDay(undefined, undefined, settings, madeAt)).toBeUndefined();
  });

  it("asks again while a review was only started, never once it is done or turned down", () => {
    expect(inviteDay(latest, { state: "started" }, settings, madeAt)).toBe("2026-12-22");
    expect(inviteDay(latest, { state: "done" }, settings, madeAt)).toBeUndefined();
    expect(inviteDay(latest, { state: "dismissed" }, settings, madeAt)).toBeUndefined();
  });

  it("asks nothing while reviews or the asking are off", () => {
    expect(inviteDay(latest, undefined, { ...settings, invite: false }, madeAt)).toBeUndefined();
    expect(inviteDay(latest, undefined, { ...settings, enabled: false }, madeAt)).toBeUndefined();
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
