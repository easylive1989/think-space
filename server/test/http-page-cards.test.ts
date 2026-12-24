import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { buildPageCard } from "@think/shared";
import { makeApp, login, json } from "./helpers";

const MISSING = "00000000-0000-4000-8000-000000000000";
const PAGE = "<!doctype html><title>引擎</title><script type=module>1</script>";

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  const page = await (await ctx.app.request("/api/pages", { method: "POST", headers: { "content-type": "text/html", cookie }, body: PAGE })).json() as { id: string };
  const space = ctx.services.spaces.create("白板");
  return { ...ctx, cookie, page, space };
}
const put = (app: any, space: string, body: unknown, cookie?: string) =>
  app.request(`/api/spaces/${space}/elements`, { method: "PUT", ...json(body, cookie) });
const asVisitor = async (app: any, path: string) => {
  const res = await app.request(path);
  return `${res.status} ${await res.text()}`;
};

describe("page cards (互動頁卡) API", () => {
  it("saves a page card as its page and name, searchable by its name", async () => {
    const { app, cookie, page, space } = await setup();
    const c = buildPageCard({ pageId: page.id, title: "火箭引擎", x: 0, y: 0, index: "a0" });
    const sent = { ...c, text: "偷放的字 [[s9|假]]" };
    expect((await (await put(app, space.id, { upserts: [sent], deletes: [] }, cookie)).json()).conflicts).toEqual([]);
    const got = await (await app.request(`/api/spaces/${space.id}/elements`, { headers: { cookie } })).json();
    const saved = got.elements.find((e: any) => e.id === c.id);
    expect([saved.kind, saved.text, saved.data.customData]).toEqual(["page", "火箭引擎", { kind: "page", page: page.id, title: "火箭引擎" }]);
    const found = await (await app.request(`/api/search?q=${encodeURIComponent("火箭")}`, { headers: { cookie } })).json();
    expect(JSON.stringify(found)).toContain(c.id);
  });

  it("refuses a page card that is no embeddable", async () => {
    const { app, cookie, page, space } = await setup();
    const c = buildPageCard({ pageId: page.id, title: "x", x: 0, y: 0, index: "a0" });
    expect((await put(app, space.id, { upserts: [{ ...c, data: { ...(c.data as object), type: "iframe" } }], deletes: [] }, cookie)).status).toBe(400);
  });

  it("shows a visitor neither the page on a board nor its cover, exactly as missing ones", async () => {
    const { app, cookie, page, space } = await setup();
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#c33" } }).png().toBuffer();
    const cover = await (await app.request("/api/files", { method: "POST", headers: { "content-type": "image/png", cookie }, body: png })).json() as { id: string };
    const c = buildPageCard({ pageId: page.id, title: "引擎", cover: cover.id, x: 0, y: 0, index: "a0" });
    await put(app, space.id, { upserts: [c], deletes: [] }, cookie);
    expect(await asVisitor(app, `/api/pages/${page.id}`)).toBe(await asVisitor(app, `/api/pages/${MISSING}`));
    expect(await asVisitor(app, `/api/files/${cover.id}/thumb`)).toBe(await asVisitor(app, `/api/files/${"M".repeat(22)}/thumb`));
    expect((await app.request(`/api/spaces/${space.id}/elements`)).status).toBe(401);
    expect((await app.request(`/api/pages/${page.id}`, { headers: { cookie } })).status).toBe(200);
  });
});
