import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { TimeAgo, timeAgo } from "../src/ui/TimeAgo";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const now = Date.UTC(2026, 9, 30, 12, 0);

afterEach(cleanup);

describe("timeAgo", () => {
  it("says how long ago in the largest whole unit", () => {
    expect(timeAgo(now, now)).toBe("剛剛");
    expect(timeAgo(now - 59_000, now)).toBe("剛剛");
    expect(timeAgo(now - MINUTE, now)).toBe("1 分鐘前");
    expect(timeAgo(now - 10 * MINUTE - 30_000, now)).toBe("10 分鐘前");
    expect(timeAgo(now - 59 * MINUTE, now)).toBe("59 分鐘前");
    expect(timeAgo(now - HOUR, now)).toBe("1 小時前");
    expect(timeAgo(now - 23 * HOUR, now)).toBe("23 小時前");
    expect(timeAgo(now - DAY, now)).toBe("1 天前");
    expect(timeAgo(now - 29 * DAY, now)).toBe("29 天前");
    expect(timeAgo(now - 30 * DAY, now)).toBe("1 個月前");
    expect(timeAgo(now - 330 * DAY, now)).toBe("11 個月前");
    expect(timeAgo(now - 400 * DAY, now)).toBe("1 年前");
    expect(timeAgo(now - 3 * 365 * DAY, now)).toBe("3 年前");
  });

  it("never says 12 months: from then on it counts years", () => {
    expect(timeAgo(now - 361 * DAY, now)).toBe("1 年前");
  });

  it("takes a time ahead of this clock (another machine's) as just now", () => {
    expect(timeAgo(now + 5 * MINUTE, now)).toBe("剛剛");
  });
});

describe("TimeAgo", () => {
  it("writes the time ago with what follows it, and keeps the exact time for the machine and a tooltip", () => {
    const at = Date.now() - 10 * MINUTE;
    render(<p><TimeAgo at={at} suffix="更新" /></p>);
    const time = screen.getByText("10 分鐘前更新");
    expect(time.tagName).toBe("TIME");
    expect(time.getAttribute("datetime")).toBe(new Date(at).toISOString());
    expect(time.getAttribute("title")).toContain(String(new Date(at).getFullYear()));
  });
});

describe("TimeAgo over time", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("moves on every minute, and stops its clock once no time is shown", () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const { unmount } = render(<p><TimeAgo at={now} suffix="更新" /></p>);
    expect(screen.getByText("剛剛更新")).toBeTruthy();
    act(() => { vi.advanceTimersByTime(MINUTE); });
    expect(screen.getByText("1 分鐘前更新")).toBeTruthy();
    act(() => { vi.advanceTimersByTime(9 * MINUTE); });
    expect(screen.getByText("10 分鐘前更新")).toBeTruthy();
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
