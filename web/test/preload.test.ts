import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { preloadWhenIdle } from "../src/shell/preload";

const page = () => ({ preload: vi.fn(async () => {}) });

describe("preloadWhenIdle", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("downloads the pages one after another, only once the page has been there a while", async () => {
    const [a, b] = [page(), page()];
    let done!: () => void;
    a.preload.mockImplementation(() => new Promise<void>((r) => { done = r; }));
    preloadWhenIdle([a, b]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(a.preload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(a.preload).toHaveBeenCalledTimes(1);
    expect(b.preload).not.toHaveBeenCalled();
    done();
    await vi.advanceTimersByTimeAsync(1000);
    expect(b.preload).toHaveBeenCalledTimes(1);
  });

  it("stops when told to (signed out), and downloads nothing when the browser spares the network", async () => {
    const a = page();
    preloadWhenIdle([a])();
    vi.stubGlobal("navigator", { connection: { saveData: true } });
    preloadWhenIdle([a]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(a.preload).not.toHaveBeenCalled();
  });
});
