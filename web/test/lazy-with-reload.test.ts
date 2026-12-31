import { describe, it, expect, vi } from "vitest";
import { createElement, Suspense } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { lazyWithReload, reloadOnChunkError } from "../src/lazy-with-reload";

class MemoryStorage {
  private items = new Map<string, string>();
  getItem(k: string) { return this.items.get(k) ?? null; }
  setItem(k: string, v: string) { this.items.set(k, v); }
  removeItem(k: string) { this.items.delete(k); }
}
const gone = () => Promise.reject(new TypeError("Failed to fetch dynamically imported module"));
const there = async () => true;
const settles = (p: Promise<unknown>) =>
  Promise.race([p.then(() => true, () => true), new Promise((r) => setTimeout(() => r(false), 20))]);

describe("reloadOnChunkError", () => {
  it("reloads once when a chunk from an older deploy is gone", async () => {
    const reload = vi.fn(); const storage = new MemoryStorage();
    const loading = reloadOnChunkError(gone, storage, reload, there)();
    // the page is about to reload: keep showing the loading state instead of an error
    expect(await settles(loading)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.getItem("think.reloadedForChunk")).toBe("1");
  });

  it("does not reload with no network: the page that is here would be gone", async () => {
    const reload = vi.fn(); const storage = new MemoryStorage();
    await expect(reloadOnChunkError(gone, storage, reload, async () => false)()).rejects.toThrow(/dynamically imported/);
    expect(reload).not.toHaveBeenCalled();
    expect(storage.getItem("think.reloadedForChunk")).toBeNull();
  });

  it("gives up instead of reloading forever", async () => {
    const reload = vi.fn(); const storage = new MemoryStorage();
    storage.setItem("think.reloadedForChunk", "1");
    await expect(reloadOnChunkError(gone, storage, reload, there)()).rejects.toThrow(/dynamically imported/);
    expect(reload).not.toHaveBeenCalled();
  });

  it("clears the flag after a successful load", async () => {
    const storage = new MemoryStorage();
    storage.setItem("think.reloadedForChunk", "1");
    const mod = { default: () => null };
    expect(await reloadOnChunkError(async () => mod, storage, vi.fn())()).toBe(mod);
    expect(storage.getItem("think.reloadedForChunk")).toBeNull();
  });

  it("hands the error on instead of reloading blindly when sessionStorage is unavailable", async () => {
    const reload = vi.fn();
    const broken = { getItem() { throw new Error("SecurityError"); }, setItem() { throw new Error("SecurityError"); }, removeItem() { throw new Error("SecurityError"); } };
    await expect(reloadOnChunkError(gone, broken, reload, there)()).rejects.toThrow(/dynamically imported/);
    expect(reload).not.toHaveBeenCalled();
  });

  it("loads normally when sessionStorage is unavailable", async () => {
    const broken = { getItem() { throw new Error("SecurityError"); }, setItem() { throw new Error("SecurityError"); }, removeItem() { throw new Error("SecurityError"); } };
    const mod = { default: () => null };
    expect(await reloadOnChunkError(async () => mod, broken, vi.fn())()).toBe(mod);
  });
});

describe("lazyWithReload", () => {
  const Page = () => createElement("p", null, "頁面");
  const draw = (Lazy: ReturnType<typeof lazyWithReload>) =>
    render(createElement(Suspense, { fallback: "載入中" }, createElement(Lazy)));

  it("draws a page downloaded ahead at once, with no loader in between", async () => {
    const load = vi.fn(async () => ({ default: Page }));
    const Lazy = lazyWithReload(load);
    await Lazy.preload();
    await Lazy.preload();
    expect(draw(Lazy).container.textContent).toBe("頁面");
    expect(load).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it("loads when it is drawn otherwise, and a failed download ahead changes nothing", async () => {
    const load = vi.fn<() => Promise<{ default: typeof Page }>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ default: Page });
    const Lazy = lazyWithReload(load);
    await Lazy.preload();
    const { container } = draw(Lazy);
    expect(container.textContent).toBe("載入中");
    await act(async () => {});
    expect(container.textContent).toBe("頁面");
    cleanup();
  });
});
