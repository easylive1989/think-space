import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";
import { ImportError, type PageClipper, type PageReader } from "../src/application/page-reader";

const send = (app: ReturnType<typeof makeApp>["app"], method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(path, body === undefined ? { method, headers: cookie ? { cookie } : {} } : { method, ...json(body, cookie) });

describe("reading API", () => {
  it("answers visitors with the same 401 everywhere, whatever exists", async () => {
    const { app, services } = makeApp();
    services.reading.createFolder("秘密資料夾");                       // s1
    services.reading.createArticle({ title: "秘密文章", body: "x" });  // s2
    const bodies = new Set<string>();
    const calls: [string, string, unknown?][] = [
      ["GET", "/api/folders"], ["POST", "/api/folders", { name: "x" }], ["PATCH", "/api/folders/s1", { name: "y" }], ["PATCH", "/api/folders/s1", { color: "red" }], ["PATCH", "/api/folders/s1", { icon: "book" }],
      ["DELETE", "/api/folders/s1"], ["PATCH", "/api/folders/nope", { name: "y" }], ["PUT", "/api/folders/order", { ids: ["s1"] }], ["PUT", "/api/folders/order", { ids: ["nope"] }],
      ["GET", "/api/articles"], ["GET", "/api/articles?folder=s1"], ["POST", "/api/articles", { body: "x" }],
      ["PATCH", "/api/articles/s2", { base: 1, body: "y" }], ["PATCH", "/api/articles/s2", { audioUrl: "https://cdn.example/a.mp3" }], ["PATCH", "/api/articles/s2", { sourceUrl: "https://example.com/p" }],
      ["GET", "/api/articles/s2"], ["GET", "/api/articles/nope"], ["GET", "/api/elements/lookup?ids=s2"], ["GET", "/api/elements/lookup?ids=nope"],
      ["DELETE", "/api/articles/s2"], ["POST", "/api/articles/import", { url: "https://example.com/" }],
      ["POST", "/api/articles/clip", { url: "https://example.com/", title: "t", html: "<p>x</p>" }], ["GET", "/api/articles/s2/relations"], ["GET", "/api/articles/nope/relations"],
      ["PUT", "/api/articles/s2/played", { seconds: 12 }], ["PUT", "/api/articles/nope/played", { seconds: 12 }],
      ["DELETE", "/api/articles/s2/clip-note"], ["DELETE", "/api/articles/nope/clip-note"],
    ];
    for (const [method, path, body] of calls) {
      const res = await send(app, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    expect(services.reading.getArticle("s2")).toMatchObject({ body: "x" });
  });

  it("keeps the top folders in the order the owner sets; a new one, or one moved up from below, goes last", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const top = async () => ((await (await send(app, "GET", "/api/folders", undefined, cookie)).json()) as { id: string; name: string; parentId?: string; position: number }[])
      .filter((f) => !f.parentId).sort((a, b) => a.position - b.position).map((f) => f.name);
    for (const name of ["部落格", "新聞", "待處理"]) await send(app, "POST", "/api/folders", { name }, cookie);  // s1 s2 s3
    expect(await top()).toEqual(["部落格", "新聞", "待處理"]);
    const before = await (await send(app, "GET", "/api/folders", undefined, cookie)).json() as { id: string; updatedAt: number }[];
    expect((await send(app, "PUT", "/api/folders/order", { ids: ["s3", "s1", "s2"] }, cookie)).status).toBe(204);
    expect(await top()).toEqual(["待處理", "部落格", "新聞"]);
    // the order is the tree's: no folder looks changed
    const after = await (await send(app, "GET", "/api/folders", undefined, cookie)).json() as { id: string; updatedAt: number }[];
    for (const f of before) expect(after.find((a) => a.id === f.id)?.updatedAt).toBe(f.updatedAt);
    // a folder below one has no place among the top; moved up it goes last
    await send(app, "POST", "/api/folders", { name: "心理學", parentId: "s1" }, cookie);  // s4
    await send(app, "POST", "/api/folders", { name: "儲存文章" }, cookie);               // s5
    expect(await top()).toEqual(["待處理", "部落格", "新聞", "儲存文章"]);
    await send(app, "PATCH", "/api/folders/s4", { parentId: null }, cookie);
    expect(await top()).toEqual(["待處理", "部落格", "新聞", "儲存文章", "心理學"]);
    // renaming one keeps its place
    await send(app, "PATCH", "/api/folders/s3", { name: "Inbox", parentId: null }, cookie);
    expect(await top()).toEqual(["Inbox", "部落格", "新聞", "儲存文章", "心理學"]);
    // an order that is not exactly the top folders now (one added, moved or deleted meanwhile) changes nothing
    for (const ids of [["s1", "s2"], ["s1", "s2", "s3", "s4", "s5", "nope"], ["s1", "s1", "s2", "s3", "s4"]]) {
      const res = await send(app, "PUT", "/api/folders/order", { ids }, cookie);
      expect(res.status, ids.join()).toBe(409);
      expect(await res.json()).toEqual({ error: "folder_order_changed" });
    }
    for (const body of [{}, { ids: "s1" }, { ids: [1] }]) expect((await send(app, "PUT", "/api/folders/order", body, cookie)).status).toBe(400);
    expect(await top()).toEqual(["Inbox", "部落格", "新聞", "儲存文章", "心理學"]);
  });

  it("has no publishing: an article is the owner's alone, and a visitor gets the same 401 for it as for a missing one", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    services.reading.createArticle({ title: "文章", body: "x" });  // s1
    const visitor = async (path: string) => {
      const res = await send(app, "GET", path);
      return [res.status, await res.text()];
    };
    expect(await visitor("/api/articles/s1")).toEqual([401, JSON.stringify({ error: "unauthorized" })]);
    expect(await visitor("/api/articles/s1")).toEqual(await visitor("/api/articles/nope"));
    expect(await visitor("/api/public/articles")).toEqual(await visitor("/api/public/nope"));
    // isPublic is no part of an article: alone it is no change, and the article never says it
    expect((await send(app, "PATCH", "/api/articles/s1", { isPublic: true }, cookie)).status).toBe(400);
    const read = await (await send(app, "GET", "/api/articles/s1", undefined, cookie)).json();
    expect(read).not.toHaveProperty("isPublic");
    expect(read).not.toHaveProperty("category");
  });

  it("remembers where the owner last played an article's video or audio, without touching the article", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    await send(app, "POST", "/api/articles", { title: "集數", body: "x" }, cookie); // s1
    const fresh = await (await send(app, "GET", "/api/articles/s1", undefined, cookie)).json();
    expect(fresh.playedTo).toBeUndefined();
    expect((await send(app, "PUT", "/api/articles/s1/played", { seconds: 754.25 }, cookie)).status).toBe(204);
    expect((await send(app, "PUT", "/api/articles/s1/played", { seconds: 812.5 }, cookie)).status).toBe(204);
    const played = await (await send(app, "GET", "/api/articles/s1", undefined, cookie)).json();
    expect(played).toMatchObject({ playedTo: 812.5, version: fresh.version, updatedAt: fresh.updatedAt });
    // the list leaves it out, as it does bodies
    expect((await (await send(app, "GET", "/api/articles", undefined, cookie)).json())[0].playedTo).toBeUndefined();
    // 0: back to the start (finished, or played from the start again)
    expect((await send(app, "PUT", "/api/articles/s1/played", { seconds: 0 }, cookie)).status).toBe(204);
    expect((await (await send(app, "GET", "/api/articles/s1", undefined, cookie)).json()).playedTo).toBeUndefined();
    expect((await send(app, "PUT", "/api/articles/nope/played", { seconds: 3 }, cookie)).status).toBe(404);
    for (const body of [{}, { seconds: -1 }, { seconds: "3" }, { seconds: 1e9 }]) {
      expect((await send(app, "PUT", "/api/articles/s1/played", body, cookie)).status).toBe(400);
    }
    await send(app, "DELETE", "/api/articles/s1", undefined, cookie);
    expect((await send(app, "PUT", "/api/articles/s1/played", { seconds: 3 }, cookie)).status).toBe(404);
  });

  it("lets the owner build a folder tree", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const top = await send(app, "POST", "/api/folders", { name: " 讀書 " }, cookie);
    expect(top.status).toBe(201);
    expect(await top.json()).toMatchObject({ id: "s1", name: "讀書" });
    expect((await send(app, "POST", "/api/folders", { name: "心理學", parentId: "s1" }, cookie)).status).toBe(201);
    expect((await send(app, "POST", "/api/folders", { name: "x", parentId: "nope" }, cookie)).status).toBe(400);
    const loop = await send(app, "PATCH", "/api/folders/s1", { parentId: "s2" }, cookie);
    expect(loop.status).toBe(400);
    expect(await loop.json()).toEqual({ error: "folder_cycle" });
    expect(await (await send(app, "PATCH", "/api/folders/s2", { parentId: null, name: "心理" }, cookie)).json())
      .toMatchObject({ id: "s2", name: "心理" });
    expect((await send(app, "PATCH", "/api/folders/nope", { name: "x" }, cookie)).status).toBe(404);
    // a colour of its own (its subfolders keep theirs), and none again
    expect(await (await send(app, "PATCH", "/api/folders/s1", { color: "blue" }, cookie)).json()).toMatchObject({ id: "s1", color: "blue" });
    for (const color of ["teal", "", 3]) {
      expect((await send(app, "PATCH", "/api/folders/s1", { color }, cookie)).status).toBe(400);
    }
    const listed = await (await send(app, "GET", "/api/folders", undefined, cookie)).json();
    expect(listed.find((f: any) => f.id === "s1").color).toBe("blue");
    expect(listed.find((f: any) => f.id === "s2")).not.toHaveProperty("color");
    // moving and renaming keep it
    await send(app, "PATCH", "/api/folders/s1", { parentId: "s2", name: "讀書" }, cookie);
    expect(await (await send(app, "PATCH", "/api/folders/s1", { parentId: null }, cookie)).json()).toMatchObject({ color: "blue" });
    expect(await (await send(app, "PATCH", "/api/folders/s1", { color: null }, cookie)).json()).not.toHaveProperty("color");
    // an icon of its own, kept beside its colour; the usual folder again with null
    expect(await (await send(app, "PATCH", "/api/folders/s1", { icon: "book", color: "green" }, cookie)).json())
      .toMatchObject({ id: "s1", icon: "book", color: "green" });
    for (const icon of ["folder", "rocket", "", 1]) {
      expect((await send(app, "PATCH", "/api/folders/s1", { icon }, cookie)).status).toBe(400);
    }
    const iconed = await (await send(app, "GET", "/api/folders", undefined, cookie)).json();
    expect(iconed.find((f: any) => f.id === "s1").icon).toBe("book");
    expect(iconed.find((f: any) => f.id === "s2")).not.toHaveProperty("icon");
    expect(await (await send(app, "PATCH", "/api/folders/s1", { icon: null }, cookie)).json()).toMatchObject({ color: "green" });
    expect(await (await send(app, "PATCH", "/api/folders/s1", { name: "讀書" }, cookie)).json()).not.toHaveProperty("icon");
    expect((await (await send(app, "GET", "/api/folders", undefined, cookie)).json()).map((f: any) => f.name)).toEqual(["心理", "讀書"]);
    for (const body of [{ name: "  " }, { name: "x".repeat(201) }, {}, { name: "x", parentId: 3 }]) {
      expect((await send(app, "POST", "/api/folders", body, cookie)).status).toBe(400);
    }
  });

  it("deletes only empty folders", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    await send(app, "POST", "/api/folders", { name: "F" }, cookie);
    await send(app, "POST", "/api/articles", { body: "x", folderId: "s1" }, cookie);
    const refused = await send(app, "DELETE", "/api/folders/s1", undefined, cookie);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "folder_not_empty" });
    expect((await send(app, "DELETE", "/api/articles/s2", undefined, cookie)).status).toBe(204);
    expect((await send(app, "DELETE", "/api/folders/s1", undefined, cookie)).status).toBe(204);
    expect((await send(app, "DELETE", "/api/folders/s1", undefined, cookie)).status).toBe(404);
  });

  it("writes and reads notes, checking versions", async () => {
    const { app, clock } = makeApp();
    const cookie = await login(app);
    const created = await send(app, "POST", "/api/articles", { body: "# 標題\n內文" }, cookie);
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: "s1", title: "標題", body: "# 標題\n內文", version: 1 });
    const list = await (await send(app, "GET", "/api/articles", undefined, cookie)).json();
    expect(list).toEqual([{ id: "s1", title: "標題", version: 1, createdAt: 1000, updatedAt: 1000 }]);
    expect(await (await send(app, "GET", "/api/articles?folder=none", undefined, cookie)).json()).toHaveLength(1);
    clock.t = 2000;
    const saved = await send(app, "PATCH", "/api/articles/s1", { base: 1, body: "新的" }, cookie);
    expect(await saved.json()).toMatchObject({ body: "新的", version: 2, updatedAt: 2000 });
    const stale = await send(app, "PATCH", "/api/articles/s1", { base: 1, body: "舊的" }, cookie);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "conflict", version: 2 });
    expect(await (await send(app, "GET", "/api/articles/s1", undefined, cookie)).json()).toMatchObject({ body: "新的" });
    expect((await send(app, "GET", "/api/articles/nope", undefined, cookie)).status).toBe(404);
    expect((await send(app, "PATCH", "/api/articles/nope", { base: 1, body: "x" }, cookie)).status).toBe(404);
  });

  it("validates article writes", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    await send(app, "POST", "/api/articles", { body: "x" }, cookie);
    for (const body of [{ body: 3 }, { body: "x", sourceUrl: "javascript:alert(1)" }, { body: "x", folderId: "nope" }, { title: "x".repeat(201), body: "" }]) {
      expect((await send(app, "POST", "/api/articles", body, cookie)).status, JSON.stringify(body)).toBe(400);
    }
    // an edit names its base; a move alone does not
    for (const body of [{ body: "y" }, { title: "t" }, {}, { base: -1, body: "y" }, { folderId: "nope" }]) {
      expect((await send(app, "PATCH", "/api/articles/s1", body, cookie)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await send(app, "POST", "/api/articles", { body: "x", sourceUrl: "https://example.com/a" }, cookie)).status).toBe(201);
    // a body must fit the article limit: about 4MB as UTF-8, so 1.3M Chinese characters pass and 1.4M do not
    expect((await send(app, "POST", "/api/articles", { body: "字".repeat(1_300_000) }, cookie)).status).toBe(201);
    expect((await send(app, "POST", "/api/articles", { body: "字".repeat(1_400_000) }, cookie)).status).toBe(400);
  });

  it("lets the owner set an article's audio, only from http(s), without a version", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    const a = services.reading.createArticle({ title: "一集", body: "x" });
    const set = await send(app, "PATCH", `/api/articles/${a.id}`, { audioUrl: "https://cdn.example/a.mp3" }, cookie);
    expect(set.status).toBe(200);
    expect(await set.json()).toMatchObject({ audioUrl: "https://cdn.example/a.mp3", version: 1 });
    for (const bad of ["javascript:alert(1)", "ftp://cdn.example/a.mp3", "file:///etc/passwd", "not a url", ""]) {
      expect((await send(app, "PATCH", `/api/articles/${a.id}`, { audioUrl: bad }, cookie)).status, bad).toBe(400);
    }
    expect(services.reading.getArticle(a.id)!.audioUrl).toBe("https://cdn.example/a.mp3");
    expect((await send(app, "PATCH", `/api/articles/${a.id}`, { audioUrl: null }, cookie)).status).toBe(200);
    expect(services.reading.getArticle(a.id)!.audioUrl).toBeUndefined();
    expect((await send(app, "PATCH", "/api/articles/nope", { audioUrl: "https://cdn.example/a.mp3" }, cookie)).status).toBe(404);
  });

  it("lets the owner set where an article came from, only http(s), refusing an address another article has", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    const other = services.reading.createArticle({ title: "原本的", body: "x", sourceUrl: "https://example.com/taken" });
    const a = services.reading.createArticle({ title: "筆記", body: "x" });
    const set = await send(app, "PATCH", `/api/articles/${a.id}`, { sourceUrl: "https://example.com/p" }, cookie);
    expect(set.status).toBe(200);
    expect(await set.json()).toMatchObject({ sourceUrl: "https://example.com/p", version: 1 });
    for (const bad of ["javascript:alert(1)", "ftp://example.com/p", "not a url", "", "https://u:p@example.com/p"]) {
      expect((await send(app, "PATCH", `/api/articles/${a.id}`, { sourceUrl: bad }, cookie)).status, bad).toBe(400);
    }
    const taken = await send(app, "PATCH", `/api/articles/${a.id}`, { sourceUrl: "https://example.com/taken" }, cookie);
    expect(taken.status).toBe(409);
    expect(await taken.json()).toEqual({ error: "already_saved", article: { id: other.id, title: "原本的" } });
    expect(services.reading.getArticle(a.id)!.sourceUrl).toBe("https://example.com/p");
    expect((await send(app, "PATCH", `/api/articles/${a.id}`, { sourceUrl: null }, cookie)).status).toBe(200);
    expect(services.reading.getArticle(a.id)!.sourceUrl).toBeUndefined();
  });

  it("gives an article's links for the side panel", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    services.spaces.create("書");                                                  // s1
    services.reading.createArticle({ title: "A", body: "看 [[s1|書]]" });          // s2
    services.reading.createArticle({ title: "B", body: "引用 [[s2|A]]" });         // s3
    const rel = await (await send(app, "GET", "/api/articles/s2/relations", undefined, cookie)).json();
    expect(rel.mentions.map((m: any) => m.id)).toEqual(["s1"]);
    expect(rel.mentionedBy.map((m: any) => m.id)).toEqual(["s3"]);
    expect((await send(app, "GET", "/api/articles/nope/relations", undefined, cookie)).status).toBe(404);
  });

  it("saves a web page for the owner and says why one could not be", async () => {
    const reader: PageReader = {
      async read(url) {
        if (url.includes("blocked")) throw new ImportError("blocked_address");
        if (url.includes("slow")) throw new ImportError("timeout");
        if (url.includes("big")) throw new ImportError("too_large");
        if (url.includes("json")) throw new ImportError("not_html");
        if (url.includes("empty")) throw new ImportError("no_content");
        if (url.includes("down")) throw new ImportError("fetch_failed");
        return { url, title: "網頁", markdown: "內文\n" };
      },
    };
    const { app } = makeApp({ pageReader: reader });
    const cookie = await login(app);
    await send(app, "POST", "/api/folders", { name: "收藏" }, cookie);   // s1
    const made = await send(app, "POST", "/api/articles/import", { url: "https://example.com/a", folderId: "s1" }, cookie);
    expect(made.status).toBe(201);
    expect(await made.json()).toMatchObject({ existing: false, article: { id: "s2", title: "網頁", folderId: "s1", sourceUrl: "https://example.com/a" } });
    const again = await send(app, "POST", "/api/articles/import", { url: "https://example.com/a" }, cookie);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ existing: true, article: { id: "s2" } });
    const answers: [unknown, number, string][] = [
      [{ url: "ftp://example.com/" }, 400, "invalid_url"], [{ url: "https://blocked.example/" }, 400, "blocked_address"],
      [{ url: "https://down.example/" }, 502, "fetch_failed"], [{ url: "https://slow.example/" }, 504, "timeout"],
      [{ url: "https://big.example/" }, 413, "too_large"], [{ url: "https://json.example/" }, 415, "not_html"],
      [{ url: "https://empty.example/" }, 422, "no_content"], [{ url: "https://example.com/b", folderId: "nope" }, 400, "invalid_body"],
      [{}, 400, "invalid_body"], [{ url: 3 }, 400, "invalid_body"],
    ];
    for (const [body, status, error] of answers) {
      const res = await send(app, "POST", "/api/articles/import", body, cookie);
      expect([res.status, await res.json()], JSON.stringify(body)).toEqual([status, { error }]);
    }
  });
});

describe("clipping a page from the browser", () => {
  it("saves it to 未分類, opens what was saved before, and answers what went wrong", async () => {
    const clipper: PageClipper = {
      async clip({ html, selection }) {
        if (html.includes("empty")) throw new ImportError("no_content");
        if (html.includes("slow")) throw new ImportError("too_large");
        return { title: selection ? "" : "網頁", markdown: "內文\n" };
      },
    };
    const { app } = makeApp({ pageClipper: clipper });
    const cookie = await login(app);
    const made = await send(app, "POST", "/api/articles/clip", { url: "https://example.com/a#b", title: "分頁", html: "<p>x</p>" }, cookie);
    expect(made.status).toBe(201);
    const article = (await made.json() as { article: Record<string, unknown> }).article;
    expect(article).toMatchObject({ title: "網頁", sourceUrl: "https://example.com/a" });
    expect(article).not.toHaveProperty("folderId");
    const again = await send(app, "POST", "/api/articles/clip", { url: "https://example.com/a", title: "分頁", html: "<p>y</p>", selection: true }, cookie);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ existing: true, article: { id: article.id } });
    const answers: [unknown, number, string][] = [
      [{ url: "chrome://newtab", title: "t", html: "x" }, 400, "invalid_url"],
      [{ url: "https://example.com/e", title: "t", html: "empty" }, 422, "no_content"],
      [{ url: "https://example.com/s", title: "t", html: "slow" }, 413, "too_large"],
      [{ url: "https://example.com/n", title: "t" }, 400, "invalid_body"], [{ url: "https://example.com/n", html: "" }, 400, "invalid_body"],
      [{ url: "https://example.com/n", title: "t".repeat(501), html: "x" }, 400, "invalid_body"],
      [{ url: "https://example.com/n", html: "x", selection: "yes" }, 400, "invalid_body"], [{}, 400, "invalid_body"],
    ];
    for (const [body, status, error] of answers) {
      const res = await send(app, "POST", "/api/articles/clip", body, cookie);
      expect([res.status, await res.json()], JSON.stringify(body)).toEqual([status, { error }]);
    }
  });

  it("keeps what clipping noticed (X's markup not recognised) with the article, until the owner puts it away", async () => {
    const clipper: PageClipper = {
      clip: async ({ url }) => ({ title: "X 上的貼文", markdown: "回覆 轉發\n", ...(url.includes("x.com") ? { note: "x_unrecognized" as const } : {}) }),
    };
    const { app, services } = makeApp({ pageClipper: clipper });
    const cookie = await login(app);
    const clip = async (url: string) =>
      ((await (await send(app, "POST", "/api/articles/clip", { url, html: "<p>x</p>" }, cookie)).json()) as { article: { id: string; clipNote?: string } }).article;
    const odd = await clip("https://x.com/someone/status/1");
    expect(odd.clipNote).toBe("x_unrecognized");
    expect(await (await send(app, "GET", `/api/inbox/${odd.id}`, undefined, cookie)).json()).toMatchObject({ clipNote: "x_unrecognized" });
    const plain = await clip("https://example.com/p");
    expect(plain).not.toHaveProperty("clipNote");
    expect((await send(app, "DELETE", `/api/articles/${plain.id}/clip-note`, undefined, cookie)).status).toBe(404);

    // kept in 文件, it still says so; put away there (not an edit), it is gone for good
    services.reading.keepArticle(odd.id, null);
    const kept = (await (await send(app, "GET", `/api/articles/${odd.id}`, undefined, cookie)).json()) as { version: number; updatedAt: number; clipNote?: string };
    expect(kept.clipNote).toBe("x_unrecognized");
    expect((await send(app, "DELETE", `/api/articles/${odd.id}/clip-note`, undefined, cookie)).status).toBe(204);
    const after = (await (await send(app, "GET", `/api/articles/${odd.id}`, undefined, cookie)).json()) as Record<string, unknown>;
    expect(after).not.toHaveProperty("clipNote");
    expect(after).toMatchObject({ version: kept.version, updatedAt: kept.updatedAt });
    expect((await send(app, "DELETE", `/api/articles/${odd.id}/clip-note`, undefined, cookie)).status).toBe(404);

    // in the inbox too
    const other = await clip("https://x.com/someone/status/2");
    expect((await send(app, "DELETE", `/api/articles/${other.id}/clip-note`, undefined, cookie)).status).toBe(204);
    expect(await (await send(app, "GET", `/api/inbox/${other.id}`, undefined, cookie)).json()).not.toHaveProperty("clipNote");
  });

  it("takes a page of a few megabytes, but not more than 5", async () => {
    const { app } = makeApp({ pageClipper: { clip: async () => ({ title: "大", markdown: "內文\n" }) } });
    const cookie = await login(app);
    const ok = await send(app, "POST", "/api/articles/clip", { url: "https://example.com/big", html: "x".repeat(4 * 1024 * 1024) }, cookie);
    expect(ok.status).toBe(201);
    const huge = await send(app, "POST", "/api/articles/clip", { url: "https://example.com/huge", html: "x".repeat(5 * 1024 * 1024 + 1) }, cookie);
    expect([huge.status, await huge.json()]).toEqual([413, { error: "payload_too_large" }]);
  });
});

describe("an article's date and summary on the blog", () => {
  it("are set by the owner without an edit", async () => {
    const { app, services } = makeApp({});
    const cookie = await login(app);
    const a = services.reading.createArticle({ title: "部落格文章", body: "內文" });
    const patch = (body: unknown) => app.request(`/api/articles/${a.id}`, {
      method: "PATCH", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
    const set = await patch({ publishedOn: "2017-03-05", summary: "一段摘要" });
    expect(set.status).toBe(200);
    expect(await set.json()).toMatchObject({ publishedOn: "2017-03-05", summary: "一段摘要", version: a.version, updatedAt: a.updatedAt });
    expect((await patch({ publishedOn: "2017-02-30" })).status).toBe(400);
    expect((await patch({ summary: "字".repeat(1001) })).status).toBe(400);
    expect(await (await patch({ publishedOn: null, summary: null })).json()).not.toHaveProperty("publishedOn");
    await patch({ publishedOn: "2017-03-05" });
    expect(services.reading.listArticles(undefined).find((x) => x.id === a.id)).toMatchObject({ publishedOn: "2017-03-05" });
  });
});
