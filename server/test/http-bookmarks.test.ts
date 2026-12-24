import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { makeApp, login } from "./helpers";
import type { BookmarkReader } from "../src/application/bookmark-service";
import { ImportError } from "../src/application/page-reader";

const WIKI = "https://zh.wikipedia.org/wiki/%E5%B8%95";
const png = () => sharp({ create: { width: 120, height: 80, channels: 3, background: "#48c" } }).png().toBuffer();

function reader(over: Partial<BookmarkReader> = {}): BookmarkReader {
  return {
    read: async () => ({ title: "帕斯卡的賭注", description: "論證認為…", imageUrl: "https://upload.test/a.png" }),
    picture: async () => new Uint8Array(await png()),
    ...over,
  };
}
const preview = (app: any, body: unknown, cookie?: string) => app.request("/api/bookmarks/preview", {
  method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body),
});

describe("POST /api/bookmarks/preview (文章的書籤)", () => {
  it("reads a page for the owner, its picture kept as the site's own image", async () => {
    const { app } = makeApp({ bookmarkReader: reader() });
    const cookie = await login(app);
    const res = await preview(app, { url: WIKI }, cookie);
    expect(res.status).toBe(200);
    const b = await res.json();
    expect(b).toEqual({ url: WIKI, title: "帕斯卡的賭注", description: "論證認為…", image: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/) });
    const pic = await app.request(`/api/files/${b.image}/display`, { headers: { cookie } });
    expect(pic.status).toBe(200);
    expect(pic.headers.get("content-type")).toBe("image/webp");
    // a visitor gets a bookmark's picture only from a public article (privacy e2e), like any upload
    expect((await app.request(`/api/files/${b.image}/display`)).status).toBe(404);
  });

  it("gives visitors the same 401, reading nothing", async () => {
    let read = 0;
    const { app } = makeApp({ bookmarkReader: reader({ read: async () => { read++; return { title: "", description: "" }; } }) });
    for (const body of [{ url: WIKI }, { url: "not a url" }, {}]) {
      const res = await preview(app, body);
      expect([res.status, await res.json()]).toEqual([401, { error: "unauthorized" }]);
    }
    expect(read).toBe(0);
  });

  it("refuses an address a bookmark cannot keep", async () => {
    const { app } = makeApp({ bookmarkReader: reader() });
    const cookie = await login(app);
    expect([(await preview(app, { url: "javascript:alert(1)" }, cookie)).status]).toEqual([400]);
    const bad = await preview(app, { url: "ftp://x.test/" }, cookie);
    expect(await bad.json()).toEqual({ error: "invalid_url" });
    expect((await preview(app, { nope: 1 }, cookie)).status).toBe(400);
  });

  it("is the address alone when the page cannot be read", async () => {
    const { app } = makeApp({ bookmarkReader: reader({ read: async () => { throw new ImportError("blocked_address"); } }) });
    const cookie = await login(app);
    const res = await preview(app, { url: WIKI }, cookie);
    expect([res.status, await res.json()]).toEqual([200, { url: WIKI, title: "", description: "" }]);
  });

  it("has no picture once the account's disk is full", async () => {
    const { app } = makeApp({ bookmarkReader: reader(), quota: { limit: () => 1000, used: () => 1000 } });
    const cookie = await login(app);
    const res = await preview(app, { url: WIKI }, cookie);
    expect([res.status, await res.json()]).toEqual([200, { url: WIKI, title: "帕斯卡的賭注", description: "論證認為…" }]);
  });

  it("has no picture when what was fetched is not one", async () => {
    const { app } = makeApp({ bookmarkReader: reader({ picture: async () => new TextEncoder().encode("<html>not a picture</html>") }) });
    const cookie = await login(app);
    expect(await (await preview(app, { url: WIKI }, cookie)).json()).toEqual({ url: WIKI, title: "帕斯卡的賭注", description: "論證認為…" });
  });
});
