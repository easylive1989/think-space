import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DAY = 86_400_000;
const START = 1_800_000_000_000;

/** the module as a page that just loaded has it; `device` stays, as a device does */
async function openPage() {
  vi.resetModules();
  return import("../src/offline/shelf");
}
type Page = Awaited<ReturnType<typeof openPage>>;
const read = (id: string, more: object = {}) => ({ id, place: "docs" as const, title: `標題 ${id}`, version: 1, savedAt: Date.now(), html: `<p>${id} 的內文</p>`, highlights: [], ...more });
const ids = async (page: Page) => (await page.keptArticles()).map((a) => a.id);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  indexedDB = new IDBFactory();
  localStorage.removeItem("think.offline");
  localStorage.removeItem("think.offline.clear");
});
afterEach(() => { vi.useRealTimers(); });

async function ownersPage(): Promise<Page> {
  const page = await openPage();
  await page.turnOffline(true);
  return page;
}

describe("the articles kept on this device", () => {
  it("are none until the owner turns it on, and nothing is made on the device", async () => {
    const page = await openPage();
    page.serverSaid(true);
    await page.keepArticle(read("a"));
    expect(await ids(page)).toEqual([]);
    expect(await indexedDB.databases()).toEqual([]);
  });

  it("are the ones read, the last first, with their words and highlights", async () => {
    const page = await ownersPage();
    const highlights = [{ id: "h", quote: "內文", color: "yellow" as const, locator: { kind: "article" as const, start: 2, prefix: "", suffix: "" } }];
    await page.keepArticle(read("a", { highlights }));
    vi.setSystemTime(START + 1000);
    await page.keepArticle(read("b", { place: "inbox" }));
    expect(await page.keptArticles()).toMatchObject([
      { id: "b", place: "inbox", savedAt: START + 1000 }, { id: "a", title: "標題 a", savedAt: START, readAt: START },
    ]);
    expect(await page.keptArticle("a")).toMatchObject({ title: "標題 a", html: "<p>a 的內文</p>", highlights });
    expect(await page.keptArticle("nothing")).toBeUndefined();
    expect((await page.shelfUse()).count).toBe(2);
    expect((await page.shelfUse()).bytes).toBeGreaterThan(30);
  });

  it("are at most fifty: another takes the place of the one read longest ago, reading offline counted", async () => {
    const page = await ownersPage();
    for (let i = 0; i < 50; i++) { vi.setSystemTime(START + i); await page.keepArticle(read(`a${i}`)); }
    vi.setSystemTime(START + 100);
    await page.readOffline("a0");
    await page.keepArticle(read("new"));
    const left = await ids(page);
    expect(left).toHaveLength(50);
    expect(left).toContain("a0");
    expect(left).not.toContain("a1");
    expect(await page.keptArticle("a1")).toBeUndefined();
  });

  it("are gone, with everything on the device, once turned off", async () => {
    const page = await ownersPage();
    await page.keepArticle(read("a"));
    await page.turnOffline(false);
    expect(await ids(page)).toEqual([]);
    await page.keepArticle(read("b"));
    await page.turnOffline(true);
    expect(await ids(page)).toEqual([]);
  });

  it("are gone when the server says it is nobody, and when signing out; what another page still has open is not kept after", async () => {
    const page = await ownersPage();
    await page.keepArticle(read("a"));
    const other = await openPage();
    other.serverSaid(true);
    await other.keepArticle(read("b"));
    expect((await ids(page)).sort()).toEqual(["a", "b"]);
    await page.forgetShelf();
    expect(await ids(page)).toEqual([]);
    await other.keepArticle(read("b"));
    await page.keepArticle(read("a"));
    expect(await ids(page)).toEqual([]);
    // signed in again, it keeps again
    page.serverSaid(true);
    await page.keepArticle(read("c"));
    expect(await ids(page)).toEqual(["c"]);
    page.serverSaid(false);
    await vi.waitFor(async () => expect(await ids(page)).toEqual([]));
  });

  it("are gone after thirty days without the server, but not before", async () => {
    await (await ownersPage()).keepArticle(read("a"));
    vi.setSystemTime(START + 30 * DAY - 1);
    expect(await ids(await openPage())).toEqual(["a"]);
    vi.setSystemTime(START + 30 * DAY + 1);
    const page = await openPage();
    expect(await page.keptArticle("a")).toBeUndefined();
    vi.setSystemTime(START);
    expect(await ids(page)).toEqual([]);
  });

  it("go when the article does: deleted, no longer in 文件's list, or out of the inbox by now", async () => {
    const page = await ownersPage();
    for (const id of ["a", "b", "c"]) await page.keepArticle(read(id));
    await page.keepArticle(read("mail", { place: "inbox", until: START + DAY }));
    await page.dropArticle("a");
    vi.setSystemTime(START + 10);
    await page.keepArticle(read("made-since"));
    await page.stillInDocs(["b"], START + 5);
    expect((await ids(page)).sort()).toEqual(["b", "made-since", "mail"]);
    vi.setSystemTime(START + DAY + 1);
    expect((await ids(page)).sort()).toEqual(["b", "made-since"]);
  });

  it("are the newest version: a page open since before does not put its own back; nor one skipped meanwhile", async () => {
    const page = await ownersPage();
    await page.keepArticle(read("a", { version: 2, html: "新的" }));
    await page.keepArticle(read("a", { version: 1, html: "舊的" }));
    expect((await page.keptArticle("a"))?.html).toBe("新的");
    await page.dropArticle("a");
    await page.keepArticle(read("a", { version: 2 }));
    expect(await ids(page)).toEqual([]);
    page.articleRead("a");
    await page.keepArticle(read("a", { version: 2 }));
    expect(await ids(page)).toEqual(["a"]);
  });

  it("go on being kept by a page still open after another cleared them, but not after another signed out", async () => {
    const page = await ownersPage();
    const other = await openPage();
    await other.turnOffline(true);
    await page.keepArticle(read("a"));
    expect(await ids(page)).toEqual([]);
    page.articleRead("b");
    await page.keepArticle(read("b"));
    expect(await ids(page)).toEqual(["b"]);
    await other.forgetShelf();
    await page.keepArticle(read("a"));
    page.articleRead("a");
    await page.keepArticle(read("a"));
    expect(await ids(page)).toEqual([]);
  });

  it("a clearing that failed is done before anything is shown the next time", async () => {
    const page = await ownersPage();
    await page.keepArticle(read("a"));
    const broken = vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(() => { throw new Error("closed"); });
    await page.forgetShelf();
    broken.mockRestore();
    const next = await openPage();
    expect(await next.keptArticle("a")).toBeUndefined();
    expect(await ids(next)).toEqual([]);
    expect(localStorage.getItem("think.offline.clear")).toBeNull();
  });

  it("are read over a new connection when the browser dropped the one it had", async () => {
    const page = await ownersPage();
    await page.keepArticle(read("a"));
    vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementationOnce(() => { throw new Error("closed"); });
    expect(await ids(page)).toEqual(["a"]);
  });

  it("does without a device that keeps nothing", async () => {
    localStorage.setItem("think.offline", "on");
    vi.stubGlobal("indexedDB", undefined);
    const page = await openPage();
    page.serverSaid(true);
    await page.keepArticle(read("a"));
    expect(await ids(page)).toEqual([]);
    await page.forgetShelf();
    localStorage.removeItem("think.offline");
    await expect(page.turnOffline(true)).rejects.toThrow();
    expect(page.offlineOn()).toBe(false);
    vi.unstubAllGlobals();
  });

  it("put here by the owner stay whatever is read later, with their pictures, until taken off or signed out", async () => {
    vi.stubGlobal("fetch", async () => new Response(new Uint8Array(1000), { headers: { "content-type": "image/webp" } }));
    const page = await ownersPage();
    const mine = read("mine", { html: '<img src="/api/files/p/display">' });
    // (drawn on the page, not here yet: the page puts it here again)
    const stop = page.onHold(async (id) => { if (id === "mine") await page.keepArticle(mine); });
    expect(await page.holdArticle("nothing")).toBe(false);
    expect(await page.holdArticle("mine")).toBe(true);
    for (let i = 0; i < 51; i++) { vi.setSystemTime(START + 1 + i); await page.keepArticle(read(`a${i}`)); }
    expect(await ids(page)).toHaveLength(51);
    expect(await page.isHeld("mine")).toBe(true);
    expect((await page.keptArticle("mine"))!.pictures.size).toBe(1);
    expect(await page.shelfUse()).toMatchObject({ count: 51, held: 1 });
    // read again as it is now: still the owner's to take off
    await page.keepArticle({ ...mine, version: 2 });
    expect(await page.isHeld("mine")).toBe(true);
    await page.dropArticle("mine");
    await page.keepArticle({ ...mine, version: 2 });
    expect(await ids(page)).not.toContain("mine");
    // and put here again, then signed out
    expect(await page.holdArticle("mine")).toBe(true);
    await page.forgetShelf();
    expect(await ids(page)).toEqual([]);
    expect(await page.holdArticle("mine")).toBe(false);
    stop();
    vi.unstubAllGlobals();
  });

  it("held before a clearing are not held again after it", async () => {
    const page = await ownersPage();
    await page.keepArticle(read("a"));
    expect(await page.holdArticle("a")).toBe(true);
    await page.turnOffline(true);
    await page.keepArticle(read("a"));
    expect(await page.isHeld("a")).toBe(false);
  });

  it("go on being kept by a page whose own session ended, once signed in again elsewhere", async () => {
    const page = await ownersPage();
    await page.forgetShelf();
    await page.keepArticle(read("a"));
    const other = await openPage();
    other.serverSaid(true);
    await other.keepArticle(read("b"));
    page.articleRead("a");
    await page.keepArticle(read("a"));
    expect((await ids(page)).sort()).toEqual(["a", "b"]);
  });

  it("keep the highlights they had while those are not known", async () => {
    const page = await ownersPage();
    const highlights = [{ id: "h", quote: "x", color: "yellow" as const, locator: { kind: "article" as const, start: 0, prefix: "", suffix: "" } }];
    await page.keepArticle(read("a", { highlights }));
    await page.keepArticle(read("a", { highlights: undefined, version: 2 }));
    expect((await page.keptArticle("a"))?.highlights).toEqual(highlights);
  });

  describe("their pictures", () => {
    const image = (id: string) => `<img src="/api/files/${id}/display">`;
    const served = vi.fn();
    beforeEach(() => {
      served.mockReset().mockImplementation(async (url: string) => new Response(new Uint8Array(1000), { headers: { "content-type": url.includes("not-a-picture") ? "text/html" : "image/webp" } }));
      vi.stubGlobal("fetch", served);
    });
    afterEach(() => { vi.unstubAllGlobals(); });
    const has = async (page: Page, id: string) => [...(await page.keptArticle(id))!.pictures.keys()].sort();
    /** makes a picture there count as this big */
    const swell = async (id: string, bytes: number) => {
      const db = await new Promise<IDBDatabase>((ok) => { const r = indexedDB.open("think-offline"); r.onsuccess = () => ok(r.result); });
      await new Promise((ok) => { const tx = db.transaction("images", "readwrite"); tx.objectStore("images").put({ id, bytes }); tx.oncomplete = ok; });
      db.close();
    };

    it("are the site's own, each asked for once, and go with the last article that has them", async () => {
      const page = await ownersPage();
      await page.keepArticle(read("a", { html: `${image("p1")}${image("p2")}${image("p1")}${image("not-a-picture")}<img src="https://x.example/a.png">` }));
      await page.keepArticle(read("b", { html: image("p2") }));
      expect(served.mock.calls.map(([url]) => url)).toEqual(["/api/files/p1/display", "/api/files/p2/display", "/api/files/not-a-picture/display"]);
      expect(await has(page, "a")).toEqual(["p1", "p2"]);
      expect((await page.shelfUse()).bytes).toBeGreaterThan(2000);
      await page.dropArticle("a");
      expect(await has(page, "b")).toEqual(["p2"]);
      await page.keepArticle(read("b", { html: "<p>沒有圖了</p>", version: 2 }));
      expect((await page.shelfUse()).bytes).toBeLessThan(1000);
    });

    it("past the limit, go from the article read longest ago first; its words stay", async () => {
      const page = await ownersPage();
      for (const [i, id] of ["a", "b"].entries()) { vi.setSystemTime(START + i); await page.keepArticle(read(id, { html: image(`p-${id}`) })); await swell(`p-${id}`, 100 * 1024 * 1024 - 500); }
      vi.setSystemTime(START + 10);
      await page.keepArticle(read("c", { html: image("p-c") }));
      expect([await has(page, "a"), await has(page, "b"), await has(page, "c")]).toEqual([["p-a"], ["p-b"], ["p-c"]]);
      vi.setSystemTime(START + 11);
      await page.keepArticle(read("d", { html: image("p-d") }));
      expect([await has(page, "a"), await has(page, "b"), await has(page, "d")]).toEqual([[], ["p-b"], ["p-d"]]);
      expect((await page.keptArticle("a"))?.title).toBe("標題 a");
    });

    it("make room for words when the device has none left, the oldest first", async () => {
      const page = await ownersPage();
      await page.keepArticle(read("a", { html: image("p-a") }));
      vi.setSystemTime(START + 1);
      await page.keepArticle(read("b", { html: image("p-b") }));
      const put = IDBObjectStore.prototype.put;
      let full = 1;
      const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args: [unknown, IDBValidKey?]) {
        if (this.name === "texts" && full-- > 0) throw new DOMException("full", "QuotaExceededError");
        return put.apply(this, args);
      });
      vi.setSystemTime(START + 2);
      await page.keepArticle(read("c"));
      spy.mockRestore();
      expect(await ids(page)).toEqual(["c", "b", "a"]);
      expect([await has(page, "a"), await has(page, "b")]).toEqual([[], ["p-b"]]);
    });

    it("are not kept once signed out meanwhile", async () => {
      const page = await ownersPage();
      served.mockImplementation(async () => { await page.forgetShelf(); return new Response(new Uint8Array(9), { headers: { "content-type": "image/webp" } }); });
      await page.keepArticle(read("a", { html: image("p1") }));
      expect(await page.shelfUse()).toEqual({ count: 0, held: 0, bytes: 0 });
    });
  });
});
