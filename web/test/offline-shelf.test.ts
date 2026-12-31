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
const read = (id: string, more: object = {}) => ({ id, place: "docs" as const, title: `標題 ${id}`, html: `<p>${id} 的內文</p>`, highlights: [], ...more });
const ids = async (page: Page) => (await page.keptArticles()).map((a) => a.id);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  indexedDB = new IDBFactory();
  localStorage.removeItem("think.offline");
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
});
