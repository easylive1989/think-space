import { afterEach, describe, expect, it, vi } from "vitest";
import { clockOf, createPlayedSaver, playedToKeep, PLAYED_SAVE_MS } from "../src/reader/played";

describe("playedToKeep", () => {
  it("keeps where it stopped, to the tenth of a second", () => {
    expect(playedToKeep(754.2549, 3600)).toBe(754.3);
    expect(playedToKeep(120, undefined)).toBe(120);
    expect(playedToKeep(120, NaN)).toBe(120);
  });
  it("starts over once it is all but heard, or barely begun", () => {
    expect(playedToKeep(3571, 3600)).toBe(0);
    expect(playedToKeep(3600, 3600)).toBe(0);
    expect(playedToKeep(2.5, 3600)).toBe(0);
    expect(playedToKeep(-1, 3600)).toBe(0);
    // a short one: only its last 5%
    expect(playedToKeep(12, 40)).toBe(12);
    expect(playedToKeep(38.5, 40)).toBe(0);
    expect(playedToKeep(NaN, 3600)).toBe(0);
  });
});

describe("clockOf", () => {
  it("reads like the transcript's times", () => {
    expect(clockOf(5)).toBe("0:05");
    expect(clockOf(754.9)).toBe("12:34");
    expect(clockOf(3725)).toBe("1:02:05");
  });
});

describe("createPlayedSaver", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("sends where it is every few seconds as it plays, the latest place only", () => {
    vi.useFakeTimers();
    const send = vi.fn(async () => {});
    const saver = createPlayedSaver(send);
    for (let s = 10; s < 14; s += 0.25) saver.record(s, 3600);
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(PLAYED_SAVE_MS);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith(13.8, false);
  });

  it("sends at once as the page goes away, and 0 once it is heard to the end", () => {
    vi.useFakeTimers();
    const send = vi.fn(async () => {});
    const saver = createPlayedSaver(send);
    saver.record(100, 3600);
    saver.flush(true);
    expect(send).toHaveBeenLastCalledWith(100, true);
    saver.record(3590, 3600);
    saver.flush(true);
    expect(send).toHaveBeenLastCalledWith(0, true);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
