import { describe, it, expect } from "vitest";
import { createBookmarkService, type BookmarkReader } from "../../src/application/bookmark-service";
import { ImportError } from "../../src/application/page-reader";

const WIKI = "https://zh.wikipedia.org/wiki/%E5%B8%95";

function reader(over: Partial<BookmarkReader> = {}): BookmarkReader & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async read(url) {
      asked.push(url);
      return { title: "帕斯卡的賭注", description: "論證認為…", imageUrl: "https://upload.test/a.jpg" };
    },
    async picture(url) {
      asked.push(url);
      return new Uint8Array([1, 2, 3]);
    },
    ...over,
  };
}

describe("BookmarkService", () => {
  it("reads the page and keeps its picture as the site's own file", async () => {
    const r = reader();
    const saved: Uint8Array[] = [];
    const b = await createBookmarkService({ reader: r }).look(` ${WIKI} `, async (bytes) => { saved.push(bytes); return "file_1"; });
    expect(b).toEqual({ url: WIKI, title: "帕斯卡的賭注", description: "論證認為…", image: "file_1" });
    expect(r.asked).toEqual([WIKI, "https://upload.test/a.jpg"]);
    expect(saved).toEqual([new Uint8Array([1, 2, 3])]);
  });

  it("refuses an address a bookmark cannot keep, reading nothing", async () => {
    const r = reader();
    for (const bad of ["not a url", "javascript:alert(1)", "ftp://x.test/a"]) {
      await expect(createBookmarkService({ reader: r }).look(bad, async () => "x")).rejects.toMatchObject({ code: "invalid_url" });
    }
    expect(r.asked).toEqual([]);
  });

  it("is the address alone when the page cannot be read", async () => {
    for (const code of ["blocked_address", "timeout", "fetch_failed", "not_html", "busy"] as const) {
      const r = reader({ read: async () => { throw new ImportError(code); } });
      expect(await createBookmarkService({ reader: r }).look(WIKI, async () => "x")).toEqual({ url: WIKI, title: "", description: "" });
    }
  });

  it("has no picture when it cannot be fetched or kept (not a picture, the account's disk full)", async () => {
    const noFetch = reader({ picture: async () => { throw new ImportError("not_html"); } });
    expect((await createBookmarkService({ reader: noFetch }).look(WIKI, async () => "x")).image).toBeUndefined();
    expect((await createBookmarkService({ reader: reader() }).look(WIKI, async () => null)).image).toBeUndefined();
    expect((await createBookmarkService({ reader: reader() }).look(WIKI, async () => { throw new Error("bad image"); })).image).toBeUndefined();
  });

  it("keeps a title and description to a line and their limits", async () => {
    const r = reader({ read: async () => ({ title: `一\n二 ${"長".repeat(400)}`, description: "說".repeat(400) }) });
    const b = await createBookmarkService({ reader: r }).look(WIKI, async () => "x");
    expect([...b.title]).toHaveLength(200);
    expect(b.title.startsWith("一 二")).toBe(true);
    expect([...b.description]).toHaveLength(300);
    expect(b.image).toBeUndefined();
  });
});
