import { describe, it, expect, vi, afterEach } from "vitest";
import type { EbookProgress } from "@think/shared";
import { atEnd, pageOffset, pdfFraction, pinchStep, startLocator } from "../src/books/pdf-position";
import { createProgressSaver } from "../src/books/progress";

describe("pdf positions", () => {
  it("turns a page and how far down it into how much of the book that is", () => {
    expect(pdfFraction(1, 0, 10)).toBe(0);
    expect(pdfFraction(6, 0.5, 10)).toBeCloseTo(0.55);
    expect(pdfFraction(10, 0.999, 10)).toBeCloseTo(0.9999);
    // past the end, or a book of nothing, is never more than all of it
    expect(pdfFraction(12, 0, 10)).toBe(1);
    expect(pdfFraction(1, 0, 0)).toBe(0);
  });

  it("says how far down its page the top of the view is", () => {
    expect(pageOffset(1000, 1000, 800)).toBe(0);
    expect(pageOffset(1200, 1000, 800)).toBe(0.25);
    // the gap above a page, and the very end of it
    expect(pageOffset(990, 1000, 800)).toBe(0);
    expect(pageOffset(1800, 1000, 800)).toBeLessThan(1);
    expect(pageOffset(5, 0, 0)).toBe(0);
  });

  it("knows the view is at the end of the book: the last of it is on the screen", () => {
    expect(atEnd(9200, 800, 10000)).toBe(true);
    // a pixel short of it, as a zoomed page's sizes round
    expect(atEnd(9199, 800, 10000)).toBe(true);
    expect(atEnd(9100, 800, 10000)).toBe(false);
    // a book that fits the screen is all on it
    expect(atEnd(0, 800, 600)).toBe(true);
    // not laid out yet
    expect(atEnd(0, 0, 0)).toBe(false);
  });

  it("opens a PDF where it was left, and a book never read at its start", () => {
    expect(startLocator({ progress: { locator: { kind: "pdf", page: 7, offset: 0.4 }, fraction: 0.3 } })).toEqual({ kind: "pdf", page: 7, offset: 0.4 });
    expect(startLocator({})).toEqual({ kind: "pdf", page: 1 });
    // a passage to show comes before where the book was left
    expect(startLocator({ progress: { locator: { kind: "pdf", page: 7 }, fraction: 0.3 } }, { kind: "pdf", page: 2 })).toEqual({ kind: "pdf", page: 2 });
    expect(startLocator({ progress: { locator: { kind: "epub", cfi: "epubcfi(/6/2)" }, fraction: 0 } })).toEqual({ kind: "pdf", page: 1 });
  });
});

describe("pinchStep", () => {
  it("adds up small moves until they change the scale pdf.js keeps (hundredths)", () => {
    let carry = 1;
    let step = pinchStep(1, carry, 1.003, 0.25, 5);
    expect(step.factor).toBeNull();
    carry = step.carry;
    step = pinchStep(1, carry, 1.003, 0.25, 5);
    expect(step.factor).toBeCloseTo(1.006009);
    expect(step.carry).toBe(1);
  });

  it("stops at the smallest and largest scale", () => {
    expect(pinchStep(4, 1, 2, 0.25, 5).factor).toBeCloseTo(1.25);
    expect(pinchStep(5, 1, 1.5, 0.25, 5).factor).toBeNull();
    expect(pinchStep(0.3, 1, 0.5, 0.25, 5).factor).toBeCloseTo(0.25 / 0.3);
  });
});

describe("createProgressSaver", () => {
  afterEach(() => { vi.useRealTimers(); });
  const at = (page: number): EbookProgress => ({ locator: { kind: "pdf", page }, fraction: page / 100 });

  it("sends where the reader is 3 seconds after it moves, the latest place only", () => {
    vi.useFakeTimers();
    const send = vi.fn(async () => {});
    const saver = createProgressSaver(send);
    saver.record(at(1));
    saver.record(at(2));
    vi.advanceTimersByTime(2999);
    expect(send).not.toHaveBeenCalled();
    saver.record(at(3));
    vi.advanceTimersByTime(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith(at(3), false);
    vi.advanceTimersByTime(10_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("sends what is waiting at once as the page goes away, by keepalive, and nothing twice", () => {
    vi.useFakeTimers();
    const send = vi.fn(async () => {});
    const saver = createProgressSaver(send);
    saver.record(at(4));
    saver.flush(true);
    expect(send).toHaveBeenLastCalledWith(at(4), true);
    vi.advanceTimersByTime(5000);
    saver.flush(true);
    expect(send).toHaveBeenCalledTimes(1);
    // the same place again is not news
    saver.record(at(4));
    vi.advanceTimersByTime(5000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps going after a failed send", async () => {
    vi.useFakeTimers();
    const send = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    const saver = createProgressSaver(send);
    saver.record(at(5));
    vi.advanceTimersByTime(3000);
    await Promise.resolve();
    saver.record(at(5));
    vi.advanceTimersByTime(3000);
    // what failed to arrive is sent again
    expect(send).toHaveBeenCalledTimes(2);
  });
});
