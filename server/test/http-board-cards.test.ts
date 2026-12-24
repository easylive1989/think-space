import { describe, it, expect } from "vitest";
import { buildBoardCard } from "@think/shared";
import { makeApp, login, json } from "./helpers";

const COVER = "A".repeat(22);

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  ctx.services.spaces.create("公開白板"); // s1
  ctx.services.spaces.create("隱藏白板"); // s2
  ctx.services.spaces.create("另一個公開白板"); // s3
  ctx.services.spaces.update("s3", { coverFileId: COVER });
  ctx.services.spaces.update("s2", { coverFileId: COVER });
  return { ...ctx, cookie };
}
const put = (app: any, space: string, body: unknown, cookie?: string) =>
  app.request(`/api/spaces/${space}/elements`, { method: "PUT", ...json(body, cookie) });
const card = (spaceId: string) => buildBoardCard({ spaceId, x: 0, y: 0, index: "a0" });

describe("board cards (白板卡) API", () => {
  it("saves a board card as nothing but its space, whatever the canvas sent", async () => {
    const { app, cookie } = await setup();
    const c = card("s2");
    const sent = { ...c, text: "偷放的字 [[s3|假名]]", data: { ...(c.data as object), customData: { kind: "board", space: "s2", name: "假名" } } };
    const res = await put(app, "s1", { upserts: [sent], deletes: [] }, cookie);
    expect((await res.json()).conflicts).toEqual([]);
    const got = await (await app.request("/api/spaces/s1/elements", { headers: { cookie } })).json();
    const saved = got.elements.find((e: any) => e.id === c.id);
    expect(saved.kind).toBe("board");
    expect(saved.text).toBe("[[s2|]]");
    expect(saved.data.customData).toEqual({ kind: "board", space: "s2" });
  });

  it("refuses a board card of the space it is in, or one naming no space", async () => {
    const { app, cookie } = await setup();
    const self = card("s1");
    const none = { ...card("s2"), data: { ...(card("s2").data as object), customData: { kind: "board" } } };
    const res = await (await put(app, "s1", { upserts: [self, none], deletes: [] }, cookie)).json();
    expect(res.conflicts.map((c: any) => c.id).sort()).toEqual([self.id, none.id].sort());
    expect(res.versions).toEqual({});
  });

  it("refuses a board card that is no embeddable", async () => {
    const { app, cookie } = await setup();
    const c = card("s2");
    expect((await put(app, "s1", { upserts: [{ ...c, data: { ...(c.data as object), type: "rectangle" } }], deletes: [] }, cookie)).status).toBe(400);
  });

  it("is never offered as something to mention: its space is", async () => {
    const { app, cookie } = await setup();
    await put(app, "s1", { upserts: [card("s2")], deletes: [] }, cookie);
    const offered = await (await app.request("/api/elements/search?q=&spaceId=s1", { headers: { cookie } })).json();
    expect(offered.filter((s: any) => s.kind === "board")).toEqual([]);
  });

  it("is listed in its space's 被提到, and never found by search", async () => {
    const { app, cookie } = await setup();
    const c = card("s2");
    await put(app, "s1", { upserts: [c], deletes: [] }, cookie);
    const by = await (await app.request("/api/spaces/s2/mentioned-by", { headers: { cookie } })).json();
    expect(by.map((s: any) => s.id)).toEqual([c.id]);
    const found = await (await app.request(`/api/search?q=${encodeURIComponent("隱藏白板")}`, { headers: { cookie } })).json();
    expect(JSON.stringify(found)).not.toContain(c.id);
  });

  it("looks up a space with its cover, for the owner only", async () => {
    const { app, cookie } = await setup();
    const owner = await (await app.request("/api/elements/lookup?ids=s2,s3", { headers: { cookie } })).json();
    expect(owner).toEqual([
      expect.objectContaining({ status: "ok", id: "s2", kind: "space", label: "隱藏白板", coverFileId: COVER }),
      expect.objectContaining({ status: "ok", id: "s3", kind: "space", label: "另一個公開白板", coverFileId: COVER }),
    ]);
    expect((await app.request("/api/elements/lookup?ids=s2,s3")).status).toBe(401);
  });

});
