import { describe, expect, it } from "vitest";
import { reviewNote } from "../src/pages/ReviewSettings";

describe("每日回顧's time", () => {
  it("says a morning hour makes the day before's review, an evening one that same day's", () => {
    expect(reviewNote({ enabled: true, hour: 5 })).toContain("每天 05:00 產生前一天的");
    expect(reviewNote({ enabled: true, hour: 11 })).toContain("每天 11:00 產生前一天的");
    expect(reviewNote({ enabled: true, hour: 12 })).toContain("每天 12:00 產生當天的");
    expect(reviewNote({ enabled: true, hour: 21 })).toContain("21:00 以後打開的算進隔天");
    expect(reviewNote({ enabled: false, hour: 21 })).toContain("關掉時不產生回顧");
  });
});
