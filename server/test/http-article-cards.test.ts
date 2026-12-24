import { describe, it, expect } from "vitest";
import { buildArticleCard } from "@think/shared";
import { makeApp, login, json } from "./helpers";

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  ctx.services.spaces.create("公開白板"); // s1
  ctx.services.spaces.create("隱藏白板"); // s2
  const hidden = ctx.services.reading.createArticle({ title: "秘密筆記", body: "藏起來的內容 [[s2|隱藏白板]]" });
  const shown = ctx.services.reading.createArticle({ title: "公開筆記", body: "# 標題\n\n看得到的開頭，提到 [[s2|隱藏白板]] 與 [[s1|公開白板]]。" });
  return { ...ctx, cookie, hidden: hidden.id, shown: shown.id };
}
const put = (app: any, space: string, body: unknown, cookie?: string) =>
  app.request(`/api/spaces/${space}/elements`, { method: "PUT", ...json(body, cookie) });
const card = (articleId: string) => buildArticleCard({ articleId, x: 0, y: 0, index: "a0" });

describe("article cards (文章卡) API", () => {
  it("saves an article card as nothing but its article, whatever the canvas sent", async () => {
    const { app, cookie, hidden } = await setup();
    const c = card(hidden);
    const sent = { ...c, text: "偷放的字 [[s2|假名]]", data: { ...(c.data as object), link: "https://example.com/", customData: { kind: "reading", article: hidden, title: "假名" } } };
    const res = await put(app, "s1", { upserts: [sent], deletes: [] }, cookie);
    expect((await res.json()).conflicts).toEqual([]);
    const got = await (await app.request("/api/spaces/s1/elements", { headers: { cookie } })).json();
    const saved = got.elements.find((e: any) => e.id === c.id);
    expect(saved.kind).toBe("reading");
    expect(saved.text).toBe(`[[${hidden}|]]`);
    expect(saved.data.link).toBe(`thinkspace://card/${c.id}`);
    expect(saved.data.customData).toEqual({ kind: "reading", article: hidden });
  });

  it("refuses an article card naming no article, or one that is no embeddable", async () => {
    const { app, cookie } = await setup();
    const none = { ...card("x"), data: { ...(card("x").data as object), customData: { kind: "reading" } } };
    const res = await (await put(app, "s1", { upserts: [none], deletes: [] }, cookie)).json();
    expect(res.conflicts.map((c: any) => c.id)).toEqual([none.id]);
    const c = card("x");
    expect((await put(app, "s1", { upserts: [{ ...c, data: { ...(c.data as object), type: "rectangle" } }], deletes: [] }, cookie)).status).toBe(400);
  });

  it("is listed in its article's 被提到, and never found by search nor offered to mention", async () => {
    const { app, cookie, hidden } = await setup();
    const c = card(hidden);
    await put(app, "s1", { upserts: [c], deletes: [] }, cookie);
    const rel = await (await app.request(`/api/articles/${hidden}/relations`, { headers: { cookie } })).json();
    expect(rel.mentionedBy).toEqual([expect.objectContaining({ id: c.id, kind: "reading", label: "文章卡", spaceId: "s1" })]);
    const found = await (await app.request(`/api/search?q=${encodeURIComponent("秘密筆記")}`, { headers: { cookie } })).json();
    expect(JSON.stringify(found.elements ?? [])).not.toContain(c.id);
    const offered = await (await app.request("/api/elements/search?q=&spaceId=s1", { headers: { cookie } })).json();
    expect(offered.filter((s: any) => s.kind === "reading" && s.id === c.id)).toEqual([]);
  });

  it("looks up an article with its excerpt: its summary when it has one, else the start of its words", async () => {
    const { app, cookie, hidden, shown } = await setup();
    let [a, b] = await (await app.request(`/api/elements/lookup?ids=${hidden},${shown}`, { headers: { cookie } })).json();
    expect(a).toEqual(expect.objectContaining({ status: "ok", kind: "article", label: "秘密筆記", folderPath: "", excerpt: "藏起來的內容 隱藏白板" }));
    expect(b.excerpt).toBe("標題 看得到的開頭，提到 隱藏白板 與 公開白板。");
    await app.request(`/api/articles/${hidden}`, { method: "PATCH", ...json({ summary: "這是摘要" }, cookie) });
    [a] = await (await app.request(`/api/elements/lookup?ids=${hidden}`, { headers: { cookie } })).json();
    expect(a.excerpt).toBe("這是摘要");
  });

  it("tells a visitor nothing of an article card's article", async () => {
    const { app, hidden } = await setup();
    const [a, b] = [await app.request(`/api/elements/lookup?ids=${hidden}`), await app.request("/api/elements/lookup?ids=zzz")];
    expect(a.status).toBe(401);
    expect(await a.text()).toBe(await b.text());
  });
});
